// Small dependency-free metrics registry rendered in Prometheus text format.
// Runtime-neutral: works in Node and in a Cloudflare Worker isolate.

function escapeLabel(value) {
  return String(value).replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/"/g, '\\"');
}

function labelString(labels) {
  if (!labels) return "";
  const keys = Object.keys(labels).filter(key => labels[key] !== undefined && labels[key] !== null).sort();
  if (!keys.length) return "";
  return `{${keys.map(key => `${key}="${escapeLabel(labels[key])}"`).join(",")}}`;
}

const DURATION_BUCKETS = [5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000];

export function createMetrics({ now = () => Date.now() } = {}) {
  const counters = new Map();
  const durations = new Map();
  const startedAt = now();

  function counter(name, labels) {
    const key = name + labelString(labels);
    let entry = counters.get(key);
    if (!entry) {
      entry = { name, labels: labels || {}, value: 0 };
      counters.set(key, entry);
    }
    return entry;
  }

  function duration(name, labels) {
    const key = name + labelString(labels);
    let entry = durations.get(key);
    if (!entry) {
      entry = {
        name,
        labels: labels || {},
        count: 0,
        sum: 0,
        buckets: DURATION_BUCKETS.map(le => ({ le, count: 0 }))
      };
      durations.set(key, entry);
    }
    return entry;
  }

  return {
    inc(name, labels, by = 1) {
      counter(name, labels).value += by;
    },
    observeMs(name, milliseconds, labels) {
      const entry = duration(name, labels);
      const value = Number.isFinite(milliseconds) ? Math.max(0, milliseconds) : 0;
      entry.count += 1;
      entry.sum += value;
      for (const bucket of entry.buckets) if (value <= bucket.le) bucket.count += 1;
    },
    uptimeSeconds() {
      return Math.round((now() - startedAt) / 1000);
    },
    snapshot() {
      return {
        counters: [...counters.values()].map(entry => ({ ...entry })),
        durations: [...durations.values()].map(entry => ({
          name: entry.name,
          labels: entry.labels,
          count: entry.count,
          sum: entry.sum
        })),
        uptimeSeconds: Math.round((now() - startedAt) / 1000)
      };
    },
    render({ gauges = {} } = {}) {
      const lines = [];
      const emitted = new Set();

      for (const entry of counters.values()) {
        if (!emitted.has(entry.name)) {
          lines.push(`# TYPE ${entry.name} counter`);
          emitted.add(entry.name);
        }
        lines.push(`${entry.name}${labelString(entry.labels)} ${entry.value}`);
      }

      for (const entry of durations.values()) {
        if (!emitted.has(entry.name)) {
          lines.push(`# TYPE ${entry.name} histogram`);
          emitted.add(entry.name);
        }
        for (const bucket of entry.buckets) {
          lines.push(`${entry.name}_bucket${labelString({ ...entry.labels, le: bucket.le })} ${bucket.count}`);
        }
        lines.push(`${entry.name}_bucket${labelString({ ...entry.labels, le: "+Inf" })} ${entry.count}`);
        lines.push(`${entry.name}_sum${labelString(entry.labels)} ${entry.sum}`);
        lines.push(`${entry.name}_count${labelString(entry.labels)} ${entry.count}`);
      }

      for (const [name, value] of Object.entries(gauges)) {
        lines.push(`# TYPE ${name} gauge`);
        lines.push(`${name} ${value}`);
      }

      return lines.join("\n") + "\n";
    }
  };
}
