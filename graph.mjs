import { Annotation, StateGraph, START, END } from "@langchain/langgraph/web";

const list = () => Annotation({reducer: (a, b) => a.concat(b), default: () => []});
const State = Annotation.Root({
  tasks: Annotation(), index: Annotation(), value: Annotation(), results: list(), trace: list()
});
const step = (state, stage) => [{task: state.index + 1, stage}];
const current = state => state.tasks[state.index];
const words = text => text.match(/\S+/gu) ?? [];
const lines = text => text.split(/\r?\n/u).map(line => line.trim()).filter(Boolean);
const terms = text => new Set(text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);

export class ValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = "ValidationError";
    this.status = 400;
  }
}

function validate(tasks) {
  if (!Array.isArray(tasks) || tasks.length < 1 || tasks.length > 100)
    throw new ValidationError("Provide 1–100 tasks.");
  for (const task of tasks) {
    if (task?.kind === "sum") {
      if (!Array.isArray(task.values) || task.values.length > 1000 ||
          !task.values.every(n => Number.isInteger(n) && Math.abs(n) <= 1e6))
        throw new ValidationError("Sum accepts up to 1000 integers from -1000000 to 1000000.");
    } else if (["words", "evidence", "summary"].includes(task?.kind)) {
      if (typeof task.text !== "string" || task.text.length > 10000)
        throw new ValidationError("Text must be a string of up to 10000 characters.");
      if (task.kind === "summary" && !task.text.trim()) throw new ValidationError("Summary needs source text.");
      if (task.kind === "evidence" && (typeof task.query !== "string" || task.query.length > 240 || !terms(task.query).size))
        throw new ValidationError("Evidence needs a search phrase of up to 240 characters.");
    } else throw new ValidationError("Unknown task kind.");
  }
}

function retrieve(task) {
  const query = terms(task.query);
  return lines(task.text).map((quote, i) => ({
    line: i + 1, quote, score: [...terms(quote)].filter(word => query.has(word)).length
  })).filter(hit => hit.score).sort((a,b) => b.score-a.score || a.line-b.line).slice(0,3);
}

function review(task, value) {
  if (task.kind === "sum") return BigInt(value) === task.values.reduce((sum,n) => sum + BigInt(n), 0n);
  if (task.kind === "words") return value === (task.text.trim() ? task.text.trim().split(/\s+/u).length : 0);
  if (task.kind === "summary") return typeof value === "string" && value.length <= 1500 && value.trim() === task.text.trim();
  const source = lines(task.text);
  return value.length > 0 && value.every(hit => source[hit.line - 1] === hit.quote);
}

export const DEMO_PRESETS = Object.freeze({
  "operations-handoff": Object.freeze({
    label: "Operations handoff",
    tasks: Object.freeze([
      {kind:"evidence", query:"deployment", text:"Build passed all checks.\nDeployment is scheduled for Friday.\nOwner is Maya."},
      {kind:"sum", values:[12,7,4]}
    ])
  }),
  "evidence-missing": Object.freeze({
    label: "Evidence missing",
    tasks: Object.freeze([
      {kind:"evidence", query:"budget", text:"The release is ready.\nThe owner signed off."}
    ])
  }),
  "calculation-batch": Object.freeze({
    label: "Calculation batch",
    tasks: Object.freeze([
      {kind:"sum", values:[18,24,-5]},
      {kind:"words", text:"Review the release notes"}
    ])
  })
});

export function getDemoPayload(id) {
  const preset = Object.hasOwn(DEMO_PRESETS, id) ? DEMO_PRESETS[id] : null;
  if (!preset) throw new ValidationError("Unknown demo preset.");
  return {tasks: JSON.parse(JSON.stringify(preset.tasks))};
}

export function createRunner(summarize) {
  const workers = {
    sum: task => task.values.reduce((sum,n) => sum+n, 0),
    words: task => words(task.text).length,
    evidence: retrieve,
    summary: task => {
      if (!summarize) throw new ValidationError("Summary requires the model-enabled server.");
      return summarize(task.text);
    }
  };
  // LangGraph StateGraph: explicit planner -> specialist worker -> reviewer loop.
  const graph = new StateGraph(State).addNode("plan", s => ({trace: step(s,"plan")}));
  for (const [name,work] of Object.entries(workers)) {
    graph.addNode(name, async s => ({value: await work(current(s)), trace: step(s,name)}));
    graph.addEdge(name,"review");
  }
  graph.addNode("review", s => ({
    results: [{task: s.index+1, result: s.value, accepted: review(current(s),s.value)}],
    trace: step(s,"review"), index: s.index+1
  })).addEdge(START,"plan")
    .addConditionalEdges("plan", s => current(s).kind, Object.keys(workers))
    .addConditionalEdges("review", s => s.index < s.tasks.length ? "plan" : END, ["plan",END]);
  const compiled = graph.compile();
  return async payload => {
    validate(payload?.tasks);
    const {results,trace} = await compiled.invoke({tasks: payload.tasks,index:0}, {recursionLimit: 305});
    return {results,trace};
  };
}
