/**
 * OpenTelemetry for the API (ADR 0019). Loaded before the app with `--import`, so the
 * instrumentations can patch http, pg, pino and fastify as they are first imported.
 * Off unless OTEL_EXPORTER_OTLP_ENDPOINT is set; the exporters read that variable.
 */
import { register } from 'node:module';

if (process.env.OTEL_EXPORTER_OTLP_ENDPOINT) {
  // ESM modules can only be patched through a loader hook.
  register('@opentelemetry/instrumentation/hook.mjs', import.meta.url);

  const [
    { NodeSDK },
    { OTLPTraceExporter },
    { OTLPMetricExporter },
    { OTLPLogExporter },
    { PeriodicExportingMetricReader },
    { BatchLogRecordProcessor },
    { HttpInstrumentation },
    { PgInstrumentation },
    { PinoInstrumentation },
    { default: FastifyOtelInstrumentation },
    { resourceFromAttributes },
    { redactSpanUrls },
  ] = await Promise.all([
    import('@opentelemetry/sdk-node'),
    import('@opentelemetry/exporter-trace-otlp-proto'),
    import('@opentelemetry/exporter-metrics-otlp-proto'),
    import('@opentelemetry/exporter-logs-otlp-proto'),
    import('@opentelemetry/sdk-metrics'),
    import('@opentelemetry/sdk-logs'),
    import('@opentelemetry/instrumentation-http'),
    import('@opentelemetry/instrumentation-pg'),
    import('@opentelemetry/instrumentation-pino'),
    import('@fastify/otel'),
    import('@opentelemetry/resources'),
    import('./redact.ts'),
  ]);

  const quiet = (url: string | undefined) => url === '/api/health';

  const sdk = new NodeSDK({
    resource: resourceFromAttributes({
      'service.name': process.env.OTEL_SERVICE_NAME ?? 'resmap-api',
      'service.namespace': 'resmap',
      'deployment.environment.name': process.env.DEPLOYMENT_ENVIRONMENT ?? 'local',
    }),
    traceExporter: new OTLPTraceExporter(),
    metricReaders: [
      new PeriodicExportingMetricReader({
        exporter: new OTLPMetricExporter(),
        exportIntervalMillis: Number(process.env.OTEL_METRIC_EXPORT_INTERVAL ?? 15_000),
      }),
    ],
    logRecordProcessors: [new BatchLogRecordProcessor({ exporter: new OTLPLogExporter() })],
    instrumentations: [
      new HttpInstrumentation({
        ignoreIncomingRequestHook: (req) => quiet(req.url),
        // The callback URL carries the authorization code and state (ADR 0019, 2).
        requestHook: (span, req) => {
          if ('url' in req && typeof req.url === 'string') redactSpanUrls(span, req.url);
        },
        headersToSpanAttributes: { server: { requestHeaders: [], responseHeaders: [] } },
      }),
      new PgInstrumentation({ enhancedDatabaseReporting: false }),
      new PinoInstrumentation(),
      new FastifyOtelInstrumentation({
        registerOnInitialization: true,
        ignorePaths: (o: { url: string }) => quiet(o.url),
        // @fastify/otel records url.path with the query string
        requestHook: (
          span: { setAttribute(k: string, v: string): unknown },
          req: { url: string },
        ) => redactSpanUrls(span, req.url),
      }),
    ],
  });
  sdk.start();

  const stop = () => void sdk.shutdown();
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
}
