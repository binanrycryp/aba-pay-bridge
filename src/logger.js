import { appendFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

export function createLogger(root, scope = 'bridge') {
  const logDir = resolve(root, 'logs');
  mkdirSync(logDir, { recursive: true });

  const ts = () => new Date().toISOString();
  const line = (level, msg, extra) => {
    const suffix = extra === undefined ? '' : ` ${typeof extra === 'string' ? extra : JSON.stringify(extra)}`;
    return `${ts()} [${scope}] ${level} ${msg}${suffix}`;
  };

  return {
    logDir,
    info(msg, extra) {
      console.log(line('INFO', msg, extra));
    },
    warn(msg, extra) {
      console.warn(line('WARN', msg, extra));
    },
    error(msg, extra) {
      console.error(line('ERROR', msg, extra));
    },
    /** Append one JSON object as a line to logs/<name>.jsonl */
    appendJsonl(name, obj) {
      try {
        appendFileSync(resolve(logDir, name), `${JSON.stringify(obj)}\n`, 'utf8');
      } catch (err) {
        console.error(line('ERROR', `failed writing logs/${name}`, String(err)));
      }
    },
  };
}
