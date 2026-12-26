import express, {type Request, type Response, type NextFunction} from 'express';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { config } from './config.js';
import { DownloadError, type DownloadErrorDetails } from './download.js';
import { parseRequest } from './request.js';
import { createPaymentHandler } from './payment.js';
import { verifyInstaller, type VerifyRequest } from './verify.js';
import { openStore, saveReport } from './store.js';
import { publicReport } from './report.js';

mkdirSync(dirname(config.databasePath), {recursive: true, mode: 0o700});
const database = openStore(config.databasePath);
const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 'loopback');
app.use(express.json({limit:'16kb', strict:true}));

function failure(response: Response, status: number, code: string, message: string,
  details?: {reason: string} & DownloadErrorDetails) {
  response.status(status).json({success:false, error:{code,message,...details}});
}

function validate(request: Request, response: Response, next: NextFunction) {
  try {
    response.locals.input = parseRequest(request.body);
    next();
  } catch (error) {
    failure(response, 400, 'INVALID_REQUEST', error instanceof Error ? error.message : 'Invalid request');
  }
}

let active = 0;
let closing = false;
app.get('/healthz', (_request, response) => {
  response.status(closing ? 503 : 200).json({
    status: closing ? 'stopping' : 'ok',
    service:'Sigma Node DownloadTrust Agent',
    active, maxConcurrent: config.maxConcurrent,
    paymentMode: config.mode,
  });
});

function admission(_request: Request, response: Response, next: NextFunction) {
  if (closing || active >= config.maxConcurrent) {
    response.setHeader('Retry-After','10');
    failure(response, 503, 'BUSY', 'Service capacity reached; retry shortly.');
    return;
  }
  active++;
  let released = false;
  const release = () => {
    if (!released) { released = true; active--; }
  };
  response.once('finish',release);
  response.once('close',release);
  next();
}

const paymentHandler = createPaymentHandler();
app.post('/api/verify', validate, admission, paymentHandler, async (_request, response) => {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(new Error('Verification timed out')), config.timeoutMs);
  response.once('close', () => {
    if (!response.writableFinished) controller.abort(new Error('Client disconnected'));
  });
  try {
    const report = await verifyInstaller(response.locals.input as VerifyRequest, database, controller.signal);
    if (controller.signal.aborted) throw controller.signal.reason;
    if (report.artifact.platform === 'unknown') {
      failure(response,422,'UNSUPPORTED_FORMAT','Supported installer formats are Windows EXE/MSI/DLL, Android APK, and macOS DMG/PKG/APP archives.');
      return;
    }
    saveReport(database, report.reportId, report);
    response.once('finish', () => {
      try {
        const header = response.getHeader('payment-response');
        if (response.statusCode < 400 && typeof header === 'string') {
          const result = JSON.parse(Buffer.from(header,'base64').toString('utf8'));
          database.prepare('INSERT OR REPLACE INTO payment_receipts (report_id, status, network, transaction_id, recorded_at) VALUES (?, ?, ?, ?, ?)')
            .run(report.reportId,'settled',typeof result.network === 'string' ? result.network : config.payment.network,
              typeof result.transaction === 'string' ? result.transaction : null,new Date().toISOString());
        }
      } catch {
        console.error('Unable to persist payment settlement receipt for',report.reportId);
      }
      console.log(JSON.stringify({event:'verification',reportId:report.reportId,status:response.statusCode,durationMs:report.durationMs}));
    });
    response.json({success:true, ...publicReport(report)});
  } catch (error) {
    if (response.destroyed) return;
    const downloadError = error instanceof DownloadError ? error : undefined;
    const timedOut = controller.signal.aborted || downloadError?.reason === 'DOWNLOAD_TIMEOUT';
    const details = downloadError && {reason:downloadError.reason, ...downloadError.details};
    const status = timedOut ? 504 : 422;
    console.error(JSON.stringify({event:'verification_failed', status, ...details}));
    failure(response, status, timedOut ? 'TIMEOUT' : 'VERIFICATION_FAILED',
      downloadError?.message ?? (timedOut ? 'Verification exceeded the processing deadline.' :
        'Unable to inspect the supplied installer or generate its report.'), details);
  } finally {
    clearTimeout(timeout);
  }
});

app.use((_request,response) => failure(response,404,'NOT_FOUND','Endpoint not found'));
app.use((error: unknown, _request: Request, response: Response, _next: NextFunction) => {
  const status = typeof error === 'object' && error !== null && 'status' in error && error.status === 400 ? 400 : 500;
  console.error('Request failed:', error instanceof Error ? error.name : 'unknown');
  if (!response.headersSent) failure(response,status,'REQUEST_FAILED',status === 400 ? 'Malformed request' : 'Request could not be completed');
});

database.exec(`CREATE TABLE IF NOT EXISTS payment_receipts (
  report_id TEXT PRIMARY KEY, status TEXT NOT NULL, network TEXT, transaction_id TEXT, recorded_at TEXT NOT NULL
)`);
const server = app.listen(config.port,config.host,() => {
  console.log(JSON.stringify({event:'listening',host:config.host,port:config.port,mode:config.mode,openrouterConfigured:Boolean(config.openrouter.apiKey)}));
});
server.requestTimeout = 180000;
server.headersTimeout = 30000;
server.keepAliveTimeout = 5000;
function shutdown() {
  if (closing) return;
  closing = true;
  server.close(() => {
    database.close();
    process.exit(0);
  });
  const deadline = setTimeout(() => { server.closeAllConnections(); process.exit(1); }, 170000);
  deadline.unref();
}
process.on('SIGINT',shutdown);
process.on('SIGTERM',shutdown);
