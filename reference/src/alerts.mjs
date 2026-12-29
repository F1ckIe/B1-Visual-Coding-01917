import {META, BUCKET_MS, SERVICE_IDS} from './constants.mjs'
import {summarize} from './metrics.mjs'

const start = Date.parse(META.dataset_start)
const end = Date.parse(META.dataset_end)
const pairs = [
  ['errorWarningPct', 'errorCriticalPct'],
  ['p95WarningMs', 'p95CriticalMs']
]
const decimal = /^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/
const integer = /^[1-9]\d*$/

// Keep draft values separate from the four applied values. Never return a partial set.
export function validateThresholds(draft) {
  const normalized = {}
  const errors = {}
  for (const [warning, critical] of pairs) {
    const rate = warning === 'errorWarningPct'
    for (const field of [warning, critical]) {
      const value = draft && Object.hasOwn(draft, field) ? draft[field] : undefined
      const text = typeof value === 'number' || typeof value === 'string' ? String(value) : ''
      if (!(rate ? decimal : integer).test(text) ||
          Number(text) <= 0 || Number(text) > (rate ? 100 : 5000)) {
        errors[field] = rate ? '请输入大于 0 且不超过 100 的百分数，最多两位小数'
                             : '请输入 1 至 5000 的整数毫秒值'
      } else {
        normalized[field] = Number(text)
      }
    }
    if (!errors[warning] && !errors[critical] && normalized[warning] >= normalized[critical]) {
      errors[warning] = '警告阈值必须低于严重阈值'
      errors[critical] = '严重阈值必须高于警告阈值'
    }
  }
  const ok = Object.keys(errors).length === 0
  return {ok, normalized: ok ? normalized : null, errors}
}

function limitsFor(draft) {
  const result = validateThresholds(draft)
  if (!result.ok) throw new RangeError('告警阈值无效：' + Object.keys(result.errors).join(', '))
  const values = result.normalized
  // Only the validated two-decimal thresholds are converted to basis points.
  return {
    values,
    warning: BigInt(Math.round(values.errorWarningPct * 100)),
    critical: BigInt(Math.round(values.errorCriticalPct * 100))
  }
}

function assess(metrics, limits) {
  const matched = []
  if (!metrics || metrics.hasRows === false || metrics.hasRequests === false ||
      !metrics.requests || metrics.p95Ms == null) return {status:'unknown', matched}
  const {requests, errors, p95Ms} = metrics
  const n = BigInt(requests)
  const scaled = BigInt(errors) * 10000n
  if (scaled >= limits.warning * n) matched.push('errorRatePct')
  if (p95Ms >= limits.values.p95WarningMs) matched.push('p95Ms')
  const severe = scaled >= limits.critical * n || p95Ms >= limits.values.p95CriticalMs
  return {status: severe ? 'critical' : matched.length ? 'warning' : 'healthy', matched}
}

export function severityFor(metrics, thresholds) {
  return assess(metrics, limitsFor(thresholds)).status
}

function transitionFor(previous, current) {
  if (previous === current) return null
  if (previous === 'unknown' || previous === 'healthy') {
    return current === 'healthy' ? null : 'trigger'
  }
  if (current === 'healthy') return 'recover'
  return current === 'critical' ? 'escalate' : 'downgrade'
}

function orderEvents(a, b) {
  const left = a.timestamp === b.timestamp ? a.event_id : a.timestamp
  const right = a.timestamp === b.timestamp ? b.event_id : b.timestamp
  return left < right ? -1 : left > right ? 1 : 0
}

// M1 guarantees one ordered row per service and completed bucket, except fixture gaps.
// lastObservedAt is a UTC ISO string or null. Only a reading at the cursor is fresh.
export function deriveAlerts(dataset, thresholds, cursorMs) {
  if (!Number.isSafeInteger(cursorMs) || cursorMs < start || cursorMs > end ||
      (cursorMs - start) % BUCKET_MS !== 0) {
    throw new RangeError('游标须在数据范围内，按 UTC 15 分钟对齐')
  }
  const limits = limitsFor(thresholds)
  const events = []
  const byService = Object.fromEntries(SERVICE_IDS.map(id => [id, {
    status:'unknown', lastObservedAt:null, lastMetrics:null, stale:true
  }]))
  for (const row of dataset.rows) {
    const {service_id, environment, bucket_end:timestamp} = row
    const time = Date.parse(timestamp)
    if (time > cursorMs) break
    if (row.request_count === 0) continue

    const metrics = summarize([row])
    const {status:current, matched} = assess(metrics, limits)
    const previous = byService[service_id].status
    byService[service_id] = {
      status:current, lastObservedAt:timestamp, lastMetrics:metrics, stale:time !== cursorMs
    }
    const transition = transitionFor(previous, current)
    if (!transition) continue
    events.push({
      event_id:[service_id, timestamp, transition].join('|'),
      timestamp, service_id, environment, kind:'alert', transition, previous, current,
      severity:current, errorRatePct:metrics.errorRatePct, p95Ms:metrics.p95Ms,
      matched, thresholds:{...limits.values}
    })
  }
  return {byService, events:events.sort(orderEvents)}
}
