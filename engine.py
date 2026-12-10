"""Execute typed tasks through explicit planner, worker and review stages."""

def evaluate(payload):
    if not isinstance(payload, dict):
        raise ValueError("Expected an object")
    tasks = payload["tasks"]
    if not isinstance(tasks, list) or not 1 <= len(tasks) <= 100:
        raise ValueError("Provide 1–100 tasks")
    results = []
    trace = []
    for number, task in enumerate(tasks, start=1):
        kind = task["kind"]
        trace.append({"task": number, "stage": "plan"})
        if kind == "sum":
            values = task["values"]
            if not isinstance(values, list) or len(values) > 1000 or any(type(x) is not int or abs(x) > 1000000 for x in values):
                raise ValueError("Sum tasks accept up to 1000 bounded integers")
            result = sum(values)
            accepted = abs(result) <= sum(abs(value) for value in values)
        elif kind == "words":
            text = task["text"]
            if not isinstance(text, str) or len(text) > 10000:
                raise ValueError("Word count requires text of up to 10000 characters")
            result = len(text.split())
            accepted = 0 <= result <= len(text)
        else:
            raise ValueError("Unsupported task kind")
        trace.append({"task": number, "stage": kind})
        trace.append({"task": number, "stage": "review"})
        results.append({"task": number, "accepted": accepted, "result": result})
    return {"results": results, "trace": trace}
