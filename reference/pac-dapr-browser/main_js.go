package main

import (
	"encoding/json"
	"syscall/js"
)

func main() {
	js.Global().Set("pacDaprPlan", js.FuncOf(func(_ js.Value, args []js.Value) any {
		r := deny(400, "PAC_INVALID_REQUEST")
		if len(args) == 3 {
			r = route(args[0].String(), args[1].String(), args[2].String())
		}
		b, _ := json.Marshal(r)
		return string(b)
	}))
	select {}
}
