// server.js — app entry point
const path = require('path');
// Run from the project folder whatever directory PM2/cron starts us in: uploads,
// generated PDFs, mail templates and S3 source paths are resolved relative to cwd.
process.chdir(__dirname);
// Always load .env from the project folder; override so an edited .env beats
// stale values PM2 saved from an earlier start.
require('dotenv').config({ path: path.join(__dirname, '.env'), override: true });

const express = require('express');
const session = require('express-session');
const expressLayouts = require('express-ejs-layouts');

const applicationRoutes = require('./routes/application');
const trackerRoutes = require('./routes/tracker');

const app = express();
const PORT = process.env.PORT || 3000;
const isProd = process.env.NODE_ENV === 'production';
// URL prefix the app is served under behind the reverse proxy, e.g. "/application".
// Empty (default) serves from the domain root. Normalised to "/x" with no trailing slash.
const BASE_PATH = ('/' + String(process.env.BASE_PATH || '').trim().replace(/^\/+|\/+$/g, '')).replace(/^\/$/, '');

// Trust the first proxy (TLS terminated upstream) so secure cookies work in prod.
if (isProd) app.set('trust proxy', 1);

// ---- View engine (EJS + layouts) ----
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.use(expressLayouts);
app.set('layout', 'partials/layout'); // standalone pages pass { layout: false }

// ---- Body parsing (multipart is handled per-route by multer) ----
app.use(express.urlencoded({ extended: true }));
app.use(express.json());

// ---- Session (the upload endpoints stash filenames here; doAdmission reads them) ----
app.use(session({
  secret: process.env.SESSION_SECRET || 'atlas-application-form-dev-secret',
  resave: false,
  saveUninitialized: true,
  cookie: {
    httpOnly: true,
    sameSite: 'lax',
    secure: isProd, // require HTTPS for the session cookie in production
    maxAge: 1000 * 60 * 60 * 4,
  },
}));

// Views and client JS build every URL from basePath, so they follow BASE_PATH.
app.use((req, res, next) => {
  res.locals.basePath = BASE_PATH;
  // Absolute URL of the link-preview image (og:image / twitter:image); crawlers need a full URL.
  res.locals.shareImageUrl = `https://${req.hostname}${BASE_PATH}/images/atlas-share.jpg`;
  next();
});

// Everything (assets, uploads, tracker, form) is mounted under BASE_PATH.
const root = express.Router();

// ---- Static assets ----
root.use(express.static(path.join(__dirname, 'public')));
root.use('/uploads', express.static(path.resolve(process.env.UPLOAD_DIR || 'uploads')));

// ---- Routes ----
// Tracker is mounted first so the application router's catch-all /:agent
// (which would otherwise swallow /tracker/*) does not shadow it.
root.use('/tracker', trackerRoutes);
root.use('/', applicationRoutes);

app.use(BASE_PATH || '/', root);
// Also answer at the domain root, so the same process serves both its own
// subdomain and the main site's path (atlasuniversity…/<BASE_PATH>) without
// any rewrite in the proxy.
if (BASE_PATH) app.use('/', root);

// ---- 404 ----
app.use((req, res) => {
  res.status(404).render('error', { title: 'Not Found', message: 'The page you are looking for does not exist.', layout: false });
});

// ---- Error handler ----
app.use((err, req, res, next) => {
  console.error('[error]', err);
  const isMulter = err && err.code && String(err.code).startsWith('LIMIT_');
  res.status(isMulter ? 400 : 500).render('error', {
    title: 'Error',
    message: isMulter ? err.message : 'Something went wrong. Please try again.',
    layout: false,
  });
});

const server = app.listen(PORT, () => {
  console.log(`[server] ATLAS application form running on http://localhost:${PORT}${BASE_PATH || '/'}`);
});

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`[server] Port ${PORT} is already in use by another process.`);
    console.error('[server] Stop the other process (e.g. `pm2 list` for a duplicate app, or');
    console.error(`[server] \`sudo lsof -i :${PORT}\`) or set a different PORT in .env.`);
  } else {
    console.error('[server] Failed to start:', err);
  }
  process.exit(1);
});
