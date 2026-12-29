export const SERVICES=Object.freeze([
  {service_id:'api-gateway',display_name:'API 网关',environment:'production'},
  {service_id:'billing',display_name:'计费服务',environment:'production'},
  {service_id:'notification',display_name:'通知服务',environment:'staging'}
].map(Object.freeze))
export const SERVICE_IDS=Object.freeze(SERVICES.map(s=>s.service_id))
export const DEFAULT_THRESHOLDS=Object.freeze({errorWarningPct:2,errorCriticalPct:5,p95WarningMs:450,p95CriticalMs:700})
export const WINDOWS=Object.freeze([1,6,12,24])
export const SPEEDS=Object.freeze([1,2,4])
export const META=Object.freeze({schema_version:1,dataset_id:'tide-20261220-v1',seed:1092101917,
  dataset_start:'2026-12-20T00:00:00Z',dataset_end:'2026-12-21T00:00:00Z',bucket_minutes:15})
export const BUCKET_MS=900000
