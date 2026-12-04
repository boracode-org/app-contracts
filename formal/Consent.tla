--------------------------- MODULE Consent ---------------------------
EXTENDS Naturals, FiniteSets
CONSTANT CmdIds
VARIABLES phase, seen, captures, scores, accepted
vars == <<phase,seen,captures,scores,accepted>>
Init == /\ phase = "awaiting" /\ seen = {}
        /\ captures = 0 /\ scores = 0 /\ accepted = FALSE
Consent(b,k) == /\ phase \in {"awaiting","declined","ready"} /\ k \notin seen
                /\ phase' = IF b THEN "ready" ELSE "declined"
                /\ accepted' = b /\ seen' = seen \cup {k}
                /\ UNCHANGED <<captures,scores>>
Capture(k) == /\ phase = "ready" /\ k \notin seen
              /\ phase' = "captured" /\ seen' = seen \cup {k}
              /\ captures' = captures + 1 /\ UNCHANGED <<scores,accepted>>
Score(k) == /\ phase = "captured" /\ k \notin seen
            /\ phase' = "scored" /\ seen' = seen \cup {k}
            /\ scores' = scores + 1 /\ UNCHANGED <<captures,accepted>>
Next == \E k \in CmdIds : Consent(TRUE,k) \/ Consent(FALSE,k) \/ Capture(k) \/ Score(k)
Spec == Init /\ [][Next]_vars
Safety == /\ captures \in 0..1 /\ scores \in 0..1
          /\ (captures = 1 => accepted)
          /\ (scores = 1 => captures = 1 /\ phase = "scored")
          /\ (phase = "declined" => captures = 0)
=====================================================================
