// PAC's synthetic loopback adapter for Dapr Embedded's real SQLite, outbox,
// and in-memory pub/sub components. It transports opaque wake-up hints only.
package main

import (
	"bytes"
	"context"
	"crypto/subtle"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"time"

	"github.com/dapr-embedded/dapr-embedded/pkg/embedded"
	pb "github.com/dapr/dapr/pkg/proto/runtime/v1"
	"google.golang.org/grpc"
	"google.golang.org/grpc/credentials/insecure"
	"google.golang.org/grpc/metadata"
)

const (
	storeName  = "pacstate"
	pubsubName = "pacpubsub"
	topic      = "pac-projection-invalidation"
)

type hint struct {
	Epoch string `json:"epoch"`
	Head  int64  `json:"head"`
}

var uuid = regexp.MustCompile("^[a-f0-9-]{36}$")
var key = regexp.MustCompile("^[a-f0-9]{64}$")

func ensure(err error) {
	if err != nil {
		log.Fatal(err)
	}
}
func encode(v any) []byte { b, _ := json.Marshal(v); return b }

type hub struct {
	sync.Mutex
	clients  map[chan []byte]struct{}
	ready    bool
	received atomic.Int64
}

func (h *hub) push(v []byte) {
	for c := range h.clients {
		select {
		case c <- v:
		default:
			close(c)
			delete(h.clients, c)
		}
	}
}
func (h *hub) setReady(ready bool) {
	h.Lock()
	defer h.Unlock()
	h.ready = ready
	if ready {
		h.push([]byte("{\"ready\":true}"))
	} else {
		for c := range h.clients {
			close(c)
			delete(h.clients, c)
		}
	}
}
func (h *hub) forward(v hint) { h.Lock(); defer h.Unlock(); h.received.Add(1); h.push(encode(v)) }
func (h *hub) watch(w http.ResponseWriter, r *http.Request) {
	c := make(chan []byte, 8)
	h.Lock()
	if !h.ready || len(h.clients) >= 16 {
		h.Unlock()
		http.Error(w, "subscription unavailable", 503)
		return
	}
	h.clients[c] = struct{}{}
	c <- []byte("{\"ready\":true}")
	h.Unlock()
	defer func() { h.Lock(); delete(h.clients, c); h.Unlock() }()
	w.Header().Set("Content-Type", "application/x-ndjson")
	w.Header().Set("Cache-Control", "no-store")
	rctrl := http.NewResponseController(w)
	for {
		select {
		case <-r.Context().Done():
			return
		case data, ok := <-c:
			if !ok {
				return
			}
			_ = rctrl.SetWriteDeadline(time.Now().Add(3 * time.Second))
			if _, err := fmt.Fprintf(w, "%s\n", data); err != nil {
				return
			}
			if rctrl.Flush() != nil {
				return
			}
		}
	}
}
func sourceHint(data []byte) (hint, bool) {
	var h hint
	if json.Unmarshal(data, &h) == nil && uuid.MatchString(h.Epoch) && h.Head >= 0 {
		return h, true
	}
	var wrap struct {
		Value json.RawMessage `json:"value"`
	}
	if json.Unmarshal(data, &wrap) == nil && json.Unmarshal(wrap.Value, &h) == nil && uuid.MatchString(h.Epoch) && h.Head >= 0 {
		return h, true
	}
	return h, false
}
func listen(ctx context.Context, grpcAddr, apiToken string, h *hub) {
	conn, err := grpc.NewClient(grpcAddr, grpc.WithTransportCredentials(insecure.NewCredentials()))
	if err != nil {
		log.Printf("Dapr pub/sub client: %v", err)
		return
	}
	defer conn.Close()
	client := pb.NewDaprClient(conn)
	ctx = metadata.AppendToOutgoingContext(ctx, "dapr-api-token", apiToken)
	for ctx.Err() == nil {
		err := func() error {
			stream, err := client.SubscribeTopicEventsAlpha1(ctx)
			if err != nil {
				return err
			}
			defer stream.CloseSend()
			err = stream.Send(&pb.SubscribeTopicEventsRequestAlpha1{SubscribeTopicEventsRequestType: &pb.SubscribeTopicEventsRequestAlpha1_InitialRequest{
				InitialRequest: &pb.SubscribeTopicEventsRequestInitialAlpha1{PubsubName: pubsubName, Topic: topic}}})
			if err != nil {
				return err
			}
			first, err := stream.Recv()
			if err != nil {
				return err
			}
			if first.GetInitialResponse() == nil {
				return fmt.Errorf("Dapr did not acknowledge subscription")
			}
			h.setReady(true)
			defer h.setReady(false)
			for {
				event, err := stream.Recv()
				if err != nil {
					return err
				}
				msg := event.GetEventMessage()
				if msg == nil {
					return fmt.Errorf("missing Dapr event")
				}
				status := pb.TopicEventResponse_DROP
				if signal, valid := sourceHint(msg.GetData()); valid && msg.Topic == topic && msg.PubsubName == pubsubName {
					h.forward(signal)
					status = pb.TopicEventResponse_SUCCESS
				}
				err = stream.Send(&pb.SubscribeTopicEventsRequestAlpha1{SubscribeTopicEventsRequestType: &pb.SubscribeTopicEventsRequestAlpha1_EventProcessed{
					EventProcessed: &pb.SubscribeTopicEventsRequestProcessedAlpha1{Id: msg.Id, Status: &pb.TopicEventResponse{Status: status}}}})
				if err != nil {
					return err
				}
			}
		}()
		if ctx.Err() == nil {
			log.Printf("Dapr subscription reconnect: %v", err)
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(250 * time.Millisecond):
		}
	}
}
func component(name, typ string, fields map[string]string) []byte {
	list := []map[string]string{}
	for n, v := range fields {
		list = append(list, map[string]string{"name": n, "value": v})
	}
	sort.Slice(list, func(i, j int) bool { return list[i]["name"] < list[j]["name"] })
	return encode(map[string]any{"apiVersion": "dapr.io/v1alpha1", "kind": "Component",
		"metadata": map[string]string{"name": name}, "spec": map[string]any{"type": typ, "version": "v1", "metadata": list}})
}
func main() {
	resources := flag.String("resources", "", "existing private directory for two generated Dapr component manifests")
	database := flag.String("state", "", "database path for Dapr's notification mirror")
	daprPort := flag.Int("dapr-http-port", 0, "dedicated loopback HTTP API port")
	grpcPort := flag.Int("dapr-grpc-port", 0, "dedicated loopback gRPC API port")
	brokerPort := flag.Int("broker-port", 0, "loopback PAC broker port; 0 assigns an available port")
	flag.Parse()
	brokerToken, daprToken := os.Getenv("PAC_DAPR_BROKER_TOKEN"), os.Getenv("DAPR_API_TOKEN")
	if *resources == "" || *database == "" || *daprPort < 1024 || *grpcPort < 1024 || *daprPort == *grpcPort ||
		!key.MatchString(brokerToken) || !key.MatchString(daprToken) || brokerToken == daprToken {
		log.Fatal("invalid private, loopback-only adapter configuration")
	}
	for f, c := range map[string][]byte{
		"pubsub.yaml": component(pubsubName, "pubsub.in-memory", map[string]string{}),
		"state.yaml": component(storeName, "state.sqlite", map[string]string{"connectionString": *database,
			"tableName": "pac_notifications", "metadataTableName": "pac_notifications_metadata",
			"outboxPublishPubsub": pubsubName, "outboxPublishTopic": topic}),
	} {
		file := filepath.Join(*resources, f)
		prior, err := os.ReadFile(file)
		if err == nil {
			if !bytes.Equal(prior, c) {
				log.Fatal("refusing to replace different Dapr component configuration")
			}

		} else {
			if !os.IsNotExist(err) {
				ensure(err)
			}
			ensure(os.WriteFile(file, c, 0600))
		}
	}
	if os.Getenv("DAPR_HOST_IP") == "" {
		ensure(os.Setenv("DAPR_HOST_IP", "127.0.0.1"))
	}
	if os.Getenv("DAPR_HOST_IP") != "127.0.0.1" {
		log.Fatal("reference adapter requires a loopback DAPR_HOST_IP")
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	h := &hub{clients: make(map[chan []byte]struct{})}
	rt, err := embedded.New(embedded.WithAppID("pac-projections"), embedded.WithHTTPPort(*daprPort),
		embedded.WithGRPCPort(*grpcPort), embedded.WithComponentsPath(*resources))
	ensure(err)
	go func() {
		if err := rt.Start(ctx); err != nil {
			log.Printf("Dapr Embedded stopped: %v", err)
		}
		stop()
	}()
	go listen(ctx, "127.0.0.1:"+strconv.Itoa(*grpcPort), daprToken, h)
	daprBase := "http://127.0.0.1:" + strconv.Itoa(*daprPort) + "/v1.0/state/" + storeName
	listener, err := net.Listen("tcp4", "127.0.0.1:"+strconv.Itoa(*brokerPort))
	ensure(err)
	mux := http.NewServeMux()
	auth := func(f http.HandlerFunc) http.HandlerFunc {
		return func(w http.ResponseWriter, r *http.Request) {
			if r.Header.Get("Origin") != "" || r.Host != listener.Addr().String() ||
				subtle.ConstantTimeCompare([]byte(r.Header.Get("Authorization")), []byte("Bearer "+brokerToken)) != 1 {
				http.Error(w, "private broker", 403)
				return
			}
			f(w, r)
		}
	}
	callDapr := func(ctx context.Context, method, path string, body io.Reader) (*http.Response, error) {
		req, err := http.NewRequestWithContext(ctx, method, daprBase+path, body)
		if err != nil {
			return nil, err
		}
		req.Header.Set("dapr-api-token", daprToken)
		req.Header.Set("Content-Type", "application/json")
		return (&http.Client{Timeout: 2 * time.Second}).Do(req)
	}
	mux.HandleFunc("GET /watch", auth(h.watch))
	mux.HandleFunc("GET /status", auth(func(w http.ResponseWriter, r *http.Request) {
		epoch := r.URL.Query().Get("epoch")
		if !uuid.MatchString(epoch) {
			http.Error(w, "invalid scope", 400)
			return
		}
		resp, err := callDapr(r.Context(), "GET", "/"+epoch, nil)
		if err != nil {
			http.Error(w, "Dapr state unavailable", 503)
			return
		}
		defer resp.Body.Close()
		var persisted hint
		if resp.StatusCode == 200 {
			if json.NewDecoder(resp.Body).Decode(&persisted) != nil {
				http.Error(w, "unreadable Dapr state", 503)
				return
			}
		}
		if resp.StatusCode != 200 && resp.StatusCode != 204 {
			http.Error(w, "Dapr state unavailable", 503)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{"daprDeliveries": h.received.Load(), "state": persisted})
	}))
	mux.HandleFunc("POST /publish", auth(func(w http.ResponseWriter, r *http.Request) {
		h.Lock()
		ready := h.ready && len(h.clients) > 0
		h.Unlock()
		if !ready {
			http.Error(w, "Dapr subscriber unavailable", 503)
			return
		}
		if !strings.EqualFold(r.Header.Get("Content-Type"), "application/json") {
			http.Error(w, "JSON required", 415)
			return
		}
		dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1024))
		dec.DisallowUnknownFields()
		var v hint
		if dec.Decode(&v) != nil || !uuid.MatchString(v.Epoch) || v.Head < 0 || dec.Decode(new(any)) != io.EOF {
			http.Error(w, "invalid hint", 400)
			return
		}
		tx := map[string]any{"operations": []any{map[string]any{"operation": "upsert", "request": map[string]any{"key": v.Epoch, "value": v, "metadata": map[string]string{"contentType": "application/json"}}}}}
		resp, err := callDapr(r.Context(), "POST", "/transaction", bytes.NewReader(encode(tx)))
		if err != nil {
			http.Error(w, "Dapr outbox unavailable", 503)
			return
		}
		defer resp.Body.Close()
		if resp.StatusCode != 204 {
			log.Printf("Dapr outbox rejected transaction: %d", resp.StatusCode)
			http.Error(w, "Dapr outbox unavailable", 503)
			return
		}
		w.WriteHeader(204)
	}))
	s := &http.Server{Handler: mux, ReadHeaderTimeout: 3 * time.Second, IdleTimeout: 15 * time.Second, MaxHeaderBytes: 8192, BaseContext: func(net.Listener) context.Context { return ctx }}
	go func() { <-ctx.Done(); _ = s.Close() }()
	fmt.Printf("PAC_DAPR_BROKER=http://%s\n", listener.Addr().String())
	if err := s.Serve(listener); err != nil && err != http.ErrServerClosed {
		ensure(err)
	}
}
