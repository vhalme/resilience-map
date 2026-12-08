/**
 * OpenTelemetry for an aggregator (ADR 0019), as in the API: loaded before the service with
 * `--import`, off unless OTEL_EXPORTER_OTLP_ENDPOINT is set. Spans and metrics carry routes,
 * status codes and protocol codes only; database spans carry no query parameters, so no
 * share, ciphertext or owner id leaves the aggregator through telemetry.
 */
import { register } from 'node:module';

if (process.env.OTEL_EXPORTER_OTLP_ENDPOINT) {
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
  ]);

  const quiet = (url: string | undefined) => url === '/v1/health';

  const sdk = new NodeSDK({
    resource: resourceFromAttributes({
      'service.name':
        process.env.OTEL_SERVICE_NAME ??
        `aggregator-${(process.env.AGGREGATOR_PARTY ?? 'x').toLowerCase()}`,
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
        headersToSpanAttributes: { server: { requestHeaders: [], responseHeaders: [] } },
      }),
      new PgInstrumentation({ enhancedDatabaseReporting: false }),
      new PinoInstrumentation(),
      new FastifyOtelInstrumentation({
        registerOnInitialization: true,
        ignorePaths: (o: { url: string }) => quiet(o.url),
      }),
    ],
  });
  sdk.start();

  const stop = () => void sdk.shutdown();
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
}
