---------------------------- MODULE ReviewedShipping ----------------------------
EXTENDS Naturals
CONSTANT Mode
VARIABLES version, source, review, order, shipped, projection, acceptedStale, writes
vars == <<version,source,review,order,shipped,projection,acceptedStale,writes>>

Init == /\ version = 0 /\ source = "A" /\ review = [revision |-> 99, address |-> "none"]
        /\ order = [id |-> 0, address |-> "none"] /\ shipped = FALSE /\ projection = "empty"
        /\ acceptedStale = FALSE /\ writes = 0

Edit == /\ version < 3
        /\ version' = version + 1
        /\ source' = IF source = "A" THEN "B" ELSE "A"
        /\ UNCHANGED <<review,order,shipped,projection,acceptedStale,writes>>
Review == /\ order.id = 0
          /\ review' = [revision |-> version, address |-> source]
          /\ UNCHANGED <<version,source,order,shipped,projection,acceptedStale,writes>>
Submit == /\ order.id = 0 /\ review.revision # 99
          /\ IF review.revision = version \/ Mode = "bypass_fresh"
             THEN /\ order' = [address |-> review.address, id |-> 1]
                  /\ acceptedStale' = (review.revision # version)
                  /\ writes' = writes + 1
                  /\ projection' = IF Mode = "feed_leak" THEN review.address ELSE "submitted"
             ELSE UNCHANGED <<order,projection,acceptedStale,writes>>
          /\ UNCHANGED <<version,source,review,shipped>>
Replay == /\ order.id # 0
          /\ IF Mode = "rewrite_replay" /\ writes < 2
             THEN /\ order' = [address |-> source,id |-> 2]
                  /\ writes' = writes + 1
             ELSE UNCHANGED <<order,writes>>
          /\ UNCHANGED <<version,source,review,shipped,projection,acceptedStale>>
Ship == /\ order.id # 0 /\ ~shipped
        /\ shipped' = TRUE /\ projection' = "shipped"
        /\ UNCHANGED <<version,source,review,order,acceptedStale,writes>>
Next == Edit \/ Review \/ Submit \/ Replay \/ Ship
Spec == Init /\ [][Next]_vars

Detail == IF order.id = 0 THEN "none" ELSE IF Mode = "live_join" THEN source ELSE order.address
NoStaleWrites == ~acceptedStale
AtMostOnce == writes <= 1
ImmutableDetail == IF order.id = 0 THEN TRUE ELSE Detail = review.address /\ order.id = 1
NoAddressInFeed == projection \in {"empty", "submitted", "shipped"}
=============================================================================
