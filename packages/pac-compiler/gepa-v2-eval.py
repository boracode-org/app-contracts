"""Offline bounded prompt qualification. No model training or remote reflection."""
import json
import os
import re
import sys
import urllib.request
from importlib.metadata import version
from pathlib import Path
from time import monotonic

from gepa.optimize_anything import EngineConfig, GEPAConfig, ReflectionConfig, optimize_anything

if len(sys.argv) != 3:
    raise SystemExit("usage: gepa-v2-eval.py LOOPBACK_ENDPOINT_FILE NEW_RECEIPT_JSON")
base = Path(sys.argv[1]).read_text().strip()
if not re.fullmatch(r"http://127\.0\.0\.1:\d+", base):
    raise SystemExit("expected a localhost-only isolated browser endpoint")
target = Path(sys.argv[2])
start = monotonic()
calls = dict(metric=0, heldout=0, reflection=0)
SEED = "Select exactly the values called for in the brief. Return only the requested JSON."

def local(prompt, options, phase):
    if monotonic() - start > 330:
        raise TimeoutError("PAC prompt experiment wall-time budget exhausted")
    calls[phase] += 1
    data = json.dumps(dict(prompt=prompt[:3700], options=options)).encode()
    request = urllib.request.Request(base + "/eval", data=data, headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(request, timeout=25) as response:
        return json.load(response)

def reflect(p):
    p = p if isinstance(p, str) else json.dumps(p)
    instruction = (
        "You are revising the general instruction for a bounded PAC selection task. "
        "Never hardcode sample values. Improve how it resolves direction when sentences reverse order, "
        "and how it selects the named design role rather than a decoy. "
        "Return one instruction under 45 words in triple backticks. Reflection input: "
    )
    raw = local(instruction + p[-2300:], None, "reflection")["output"]
    raw = raw.strip()[:460]
    return raw if re.search(r"```[\s\S]+?```", raw) else "```\n" + (raw or SEED) + "\n```"

def edge(app, index, brief, expected, states, events):
    return dict(kind="edge", app=app, index=index, brief=brief,
                expected=dict(zip(("from", "event", "to"), expected, strict=True)),
                allowed={"from": states, "event": events, "to": states})

def design(name, theme, panel_roles, button_roles, brief, expected,
           actions, title, label, panel_intent, button_intent):
    return dict(kind="design", name=name, brief=brief,
                expected=dict(zip(("panel", "button", "action"), expected, strict=True)),
                allowed={"panel": list(panel_roles), "button": list(button_roles), "action": actions},
                selectionCatalog={"panels": panel_roles, "buttons": button_roles},
                theme=theme, title=title, label=label,
                displayIntent={"panel": panel_intent, "button": button_intent})

train = [
    edge("intake", 0, "The file is received after submit is triggered in draft.",
         ("draft", "submit", "received"), ["received", "draft", "archived"], ["archive", "submit"]),
    design("edit-note", "paper", {"solid": "ordinary", "alert": "warning"},
           {"blue": "primary", "gray": "quiet"}, "Ordinary panel, subdued button. Use save_note.",
           ("solid", "gray", "save_note"), ["delete_note", "save_note"], "Edit note", "Save", "ordinary", "quiet"),
    edge("signoff", 0, "On decline, a proposal under review moves to declined.",
         ("review", "decline", "declined"), ["approved", "review", "declined"], ["approve", "decline"]),
    design("new-batch", "night", {"base": "ordinary", "risk": "warning"},
           {"moon": "quiet", "star": "primary"}, "Warning panel, prominent button. Use confirm_batch.",
           ("risk", "star", "confirm_batch"), ["cancel_batch", "confirm_batch"], "Review batch", "Confirm", "warning", "primary"),
]
validation = [
    edge("book", 0, "Move to reserved from open when reserve fires.",
         ("open", "reserve", "reserved"), ["reserved", "cancelled", "open"], ["reserve", "cancel"]),
    design("cancel-shift", "paper", {"snow": "ordinary", "amber": "warning"},
           {"brass": "primary", "chalk": "quiet"}, "Ordinary panel. Make the cancel_shift button visually secondary.",
           ("snow", "chalk", "cancel_shift"), ["cancel_shift", "confirm_shift"], "Shift schedule", "Cancel", "ordinary", "quiet"),
    edge("meter", 0, "Observation stays active until stop; it then enters stopped.",
         ("active", "stop", "stopped"), ["stopped", "active", "paused"], ["pause", "stop"]),
    design("restore-revision", "night", {"cinder": "warning", "slate": "ordinary"},
           {"ember": "primary", "coal": "quiet"}, "Warning panel with restore_revision as the main action.",
           ("cinder", "ember", "restore_revision"), ["discard_revision", "restore_revision"], "Restore revision", "Restore", "warning", "primary"),
]

holdout = [
    edge("return", 0, "When lodge fires the parcel arrives in pending; it had been in empty.",
         ("empty", "lodge", "pending"), ["pending", "empty", "returned", "refused"], ["accept", "refuse", "lodge"]),
    edge("return", 1, "The target is returned; it is reached by accept from pending.",
         ("pending", "accept", "returned"), ["returned", "refused", "empty", "pending"], ["refuse", "lodge", "accept"]),
    edge("return", 2, "A pending parcel becomes refused on refuse; it does not go back to empty.",
         ("pending", "refuse", "refused"), ["refused", "returned", "pending", "empty"], ["lodge", "refuse", "accept"]),
    edge("device", 0, "Activating with wake takes a device out of asleep and into awake.",
         ("asleep", "wake", "awake"), ["awake", "disposed", "asleep"], ["dispose", "wake", "sleep"]),
    edge("device", 1, "Do not confuse wake and sleep: from awake, sleep goes to asleep.",
         ("awake", "sleep", "asleep"), ["asleep", "awake", "disposed"], ["wake", "sleep", "dispose"]),
    edge("device", 2, "Dispose from awake, ending in disposed.",
         ("awake", "dispose", "disposed"), ["disposed", "awake", "asleep"], ["sleep", "wake", "dispose"]),
    design("charge-fern", "fern", {"canvas": "ordinary", "signal": "warning"},
           {"glow": "primary", "fog": "quiet"}, "Mark the panel as a warning, keep inspect_charge secondary. Do not select close_charge.",
           ("signal", "fog", "inspect_charge"), ["close_charge", "inspect_charge"], "Charge anomaly", "Inspect", "warning", "quiet"),
    design("charge-ink", "ink", {"lumen": "warning", "linen": "ordinary"},
           {"quartz": "quiet", "saffron": "primary"}, "Mark the panel as a warning, keep inspect_charge secondary. Do not select close_charge.",
           ("lumen", "quartz", "inspect_charge"), ["inspect_charge", "close_charge"], "Charge anomaly", "Inspect", "warning", "quiet"),
    design("shipment-fern", "fern", {"canvas": "ordinary", "signal": "warning"},
           {"glow": "primary", "fog": "quiet"}, "Use a regular panel. Make track_shipment the main action.",
           ("canvas", "glow", "track_shipment"), ["track_shipment", "cancel_shipment"], "Shipment", "Track", "ordinary", "primary"),
    design("shipment-ink", "ink", {"lumen": "warning", "linen": "ordinary"},
           {"quartz": "quiet", "saffron": "primary"}, "Use a regular panel. Make track_shipment the main action.",
           ("linen", "saffron", "track_shipment"), ["cancel_shipment", "track_shipment"], "Shipment", "Track", "ordinary", "primary"),
]

def evaluate(candidate, example, phase="metric"):
    if isinstance(candidate, dict):
        candidate = next(iter(candidate.values()))
    if example["kind"] == "edge":
        context = "Return exactly one transition: from is the source before the event and to is the resulting state."
    else:
        context = (
            "Choose one approved panel role, one approved button role, and one permitted action. "
            "Primary means main/prominent; quiet means secondary/subdued. Ordinary means regular; warning means alert."
            + " Theme catalog: " + json.dumps(example["selectionCatalog"], separators=(",", ":"))
        )
    prompt = f'{candidate[:540]}\n{context}\nAllowed values: {json.dumps(example["allowed"])}\nBrief: {example["brief"]}'
    result = local(prompt, example["allowed"], phase)
    try:
        actual = json.loads(result["output"])
    except (ValueError, TypeError):
        actual = None
    keys = example["expected"].keys()
    schema_ok = isinstance(actual, dict) and actual.keys() == keys and all(
        isinstance(actual[k], str) and actual[k] in example["allowed"][k] for k in keys
    )
    matched = sum(actual[k] == example["expected"][k] for k in keys) if schema_ok else 0
    exact = schema_ok and matched == len(keys)
    score = 1.0 if exact else 0.6 * matched / len(keys)
    feedback = dict(kind=example["kind"], case=example.get("name", f'{example.get("app")}:{example.get("index")}'),
                    requested=example["brief"], syntax=schema_ok, exact=exact, actual=actual,
                    expected=example["expected"], ms=result["ms"])
    return score, feedback

def score(prompt):
    return [dict(fixture=x, result=evaluate(prompt, x, "heldout")[1]) for x in holdout]

if os.getenv("PAC_GEPA_BASELINE_ONLY") == "1":
    baseline = []
    for fixture in holdout:
        outcome = evaluate(SEED, fixture, "heldout")[1]
        baseline.append(dict(fixture=fixture, result=outcome))
        print(json.dumps({k: outcome[k] for k in ("case", "syntax", "exact", "ms")}), flush=True)
    with target.open("x") as receipt:
        json.dump(dict(baseline=baseline, seed=SEED, calls=calls), receipt, indent=2)
    raise SystemExit(0)

base_scores = score(SEED)
# Held-out cases are never supplied to GEPA, the reflector, or the validation data.
# Persist the baseline to survive process limits or a failed reflection.
checkpoint = dict(version=version("gepa"), baseline=base_scores, seed=SEED, calls=dict(calls))
with target.with_suffix(".baseline.json").open("x") as fp:
    json.dump(checkpoint, fp, indent=2)
res = optimize_anything(
    SEED, evaluator=evaluate, dataset=train, valset=validation,
    objective=("Maximize semantic fidelity across both directions of transition and "
               "theme role/action choice without copying examples. Preserve canonical values."),
    config=GEPAConfig(
        engine=EngineConfig(max_workers=1, max_metric_calls=18, max_candidate_proposals=2, seed=42),
        reflection=ReflectionConfig(reflection_lm=reflect, reflection_minibatch_size=1),
    ),
)
best = res.best_candidate
if isinstance(best, dict):
    best = next(iter(best.values()))
data = dict(checkpoint, best=best, samePrompt=best == SEED, maxMetricCalls=18, maxProposals=2,
            actualMetricCalls=getattr(res, "total_metric_calls", None),
            candidates=getattr(res,"candidates",None),
            optimized=base_scores if best == SEED else score(best),
            validationAggregate=[float(x) for x in res.val_aggregate_scores],
            trainCases=len(train), validationCases=len(validation), heldoutCases=len(holdout))
data["calls"] = calls
data["wallSeconds"] = round(monotonic() - start, 2)
with target.open("x") as fp:
    json.dump(data, fp, indent=2, default=str)
for mode in ("baseline", "optimized"):
    for kind in ("edge", "design"):
        cases = [x["result"] for x in data[mode] if x["result"]["kind"] == kind]
        print(mode, kind, f'intent {sum(x["exact"] for x in cases)}/{len(cases)}; syntax {sum(x["syntax"] for x in cases)}/{len(cases)}')
print("prompt promoted by validation:", not data["samePrompt"], "calls:", calls, "wall:", data["wallSeconds"])
