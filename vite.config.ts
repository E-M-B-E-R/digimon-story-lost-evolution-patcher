import { defineConfig, type Plugin } from 'vite';

/**
 * The built page may not send anything anywhere: the browser itself blocks every connection. The worker is started from a
 * blob: URL (see main.ts) because such a worker inherits this policy; one loaded from a file would not.
 */
const POLICY = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  'img-src data:',
  'worker-src blob:',
  "connect-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
].join('; ');

const contentSecurityPolicy: Plugin = {
  name: 'content-security-policy',
  apply: 'build',
  transformIndexHtml: () => [
    { tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: POLICY }, injectTo: 'head-prepend' },
  ],
};

export default defineConfig({
  base: './', // works in any folder of a host
  plugins: [contentSecurityPolicy],
  build: { target: 'es2022', modulePreload: { polyfill: false } },
});
