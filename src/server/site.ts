import { readFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';

export type WebMode = {
  mode: 'local' | 'public' | 'connected';
  analysis?: 'device' | 'cloud';
  email?: boolean;
  nativeOCR?: boolean;
};
const mime: Record<string,string> = {
  html:'text/html; charset=utf-8', js:'text/javascript; charset=utf-8', css:'text/css; charset=utf-8',
  json:'application/json; charset=utf-8', woff2:'font/woff2', svg:'image/svg+xml', webp:'image/webp', jpg:'image/jpeg'
};
/** The addresses of the site. The browser shows the right page for each one. */
const pages=['/','/index.html','/signin','/sample','/plan','/costs','/decisions','/ask','/change','/import','/tests','/trace','/invite','/privacy'];
const policy = [
  "default-src 'none'", "base-uri 'none'", "form-action 'self'", "frame-ancestors 'none'",
  "style-src 'self'", "script-src 'self'", "font-src 'self'", "img-src 'self' blob:",
  "connect-src 'self'", "worker-src 'self'"
].join('; ');

// This server binds only to loopback. Refuse requests from other websites and DNS rebinding.
export function foreign(req: IncomingMessage, navigation = false) {
  const host=req.headers.host ?? '';
  const origin=req.headers.origin;
  const site=req.headers['sec-fetch-site'];
  return !['127.0.0.1','localhost'].some(name => host === name + ':' + req.socket.localPort) ||
    !!origin && origin !== 'http://' + host ||
    !navigation && !!site && !['same-origin','none'].includes(String(site));
}

// Reject attempts to read arbitrary working-tree files, even when the URL is encoded.
export function webSite(config: WebMode, directory='dist/web') {
  const read = (name: string) => readFileSync(directory + '/' + name);
  read('index.html');
  return (req: IncomingMessage, res: ServerResponse) => {
    const end = (status:number, data?: Buffer | string) => {
      res.statusCode=status;
      res.end(req.method === 'HEAD' ? undefined : data);
      return true;
    };
    res.setHeader('Content-Security-Policy',policy);
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('Permissions-Policy','camera=(), microphone=(), geolocation=(), payment=()');
    res.setHeader('Cross-Origin-Resource-Policy','same-origin');
    res.setHeader('Cross-Origin-Opener-Policy','same-origin');
    const path=(req.url ?? '').split('?')[0]!;
    const landing=pages.includes(path);
    // Personal links may open from another website. Only allow a top-level
    // navigation to the static shell. All data requests still need this origin.
    const navigation=landing&&req.method==='GET'&&req.headers['sec-fetch-mode']==='navigate'&&
      req.headers['sec-fetch-dest']==='document';
    if(foreign(req,navigation))return end(403);
    if(path.startsWith('/api/')) return false;
    if(!['GET','HEAD'].includes(req.method ?? '')) return end(405);
    if(path === '/client-config.json') return end(200,JSON.stringify(config));
    if (/^\/evidence\/(?:pottery|clinic)-(?:before|fixed)\.jpg$/.test(path)) {
      const image = read(path.slice(1));
      res.setHeader('Content-Type','image/jpeg');
      return end(200,image);
    }
    const name=landing ? 'index.html' : path.slice(1);
    if (!/^(?:index\.html|brand\.svg|[a-zA-Z0-9_-]+-[A-Z0-9]{8}\.(?:js|css|woff2|svg|webp|jpg))$/.test(name)) {
      if (req.headers['sec-fetch-mode'] !== 'navigate') return end(404);
      // Somebody typed this address. The page itself says that it does not exist.
      res.setHeader('Content-Type',mime.html!);
      return end(404,read('index.html'));
    }
    try{
      if(name !== 'index.html' && name !== 'brand.svg' &&
         !JSON.parse(read('assets.json').toString()).includes(name))return end(404);
      const data=read(name);
      res.setHeader('Content-Type',mime[name.split('.').pop()!]!);
      return end(200,data);
    }catch{
      return end(404);
    }
  };
}
