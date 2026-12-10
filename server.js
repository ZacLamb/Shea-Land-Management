const express = require('express');
const path = require('path');
const fs = require('fs');
const compression = require('compression');
const cron = require('node-cron');

const site = require('./data/site');
const services = require('./data/services');
const towns = require('./data/towns');
const db = require('./lib/db');
const analytics = require('./lib/analytics');
const report = require('./lib/report');
const articles = require('./lib/articles');
const content = require('./lib/content');
const topo = require('./lib/topo');
const ghl = require('./lib/ghl');
const quote = require('./data/quote');
const capeMap = require('./lib/capemap');
const projects = require('./data/projects');
const videos = require('./data/videos');
const workFor = (key, n) => projects.filter((p) => p.service === key).slice(0, n);

const app = express();
app.set('trust proxy', true);
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.disable('x-powered-by');
app.use(compression());
app.use(express.static(path.join(__dirname, 'public'), { maxAge: '7d' }));
app.use(express.urlencoded({ extended: false, limit: '50kb' }));
app.use(express.json({ limit: '300kb' }));

// Site photos live in public/images/site (see scripts/fetch-images.js).
let picsCache = { at: 0, pics: {} };
function sitePhotos() {
  if (Date.now() - picsCache.at < 60000) return picsCache.pics;
  const pics = {};
  for (const k of ['hero', 'hardscaping', 'clearing', 'stone']) {
    try { if (fs.statSync(path.join(__dirname, 'public/images/site', k + '.jpg')).size > 10000) pics[k] = `/images/site/${k}.jpg`; } catch { /* not there */ }
  }
  picsCache = { at: Date.now(), pics };
  return pics;
}

app.use((req, res, next) => {
  const baseUrl = site.url || `${req.protocol}://${req.get('host')}`;
  Object.assign(res.locals, {
    site, services, towns, topo, capeMap, baseUrl, pics: sitePhotos(),
    path: req.path,
    canonical: baseUrl + (req.path === '/' ? '/' : req.path.replace(/\/$/, '')),
    title: `${site.name} | ${site.tagline}`,
    description: `${site.name} is a ${site.base}, MA contractor for patios, walls, masonry, land clearing and site work on the Upper, Mid and Lower Cape. Request a free quote.`,
    schema: [],
    list: content.list,
    year: new Date().getFullYear()
  });
  next();
});

const adminOk = (req) => process.env.ADMIN_KEY && (req.query.key === process.env.ADMIN_KEY || req.get('x-api-key') === process.env.ADMIN_KEY);

// ---------- Pages ----------
app.get('/', async (req, res) => {
  const pics = res.locals.pics;
  const posts = (await articles.all()).slice(0, 3).map((p) => ({ ...p, img: pics[(content.serviceBySlug(p.service) || {}).key] }));
  res.render('home', { posts, photos: projects.slice(0, 8), workCount: projects.length, schema: [content.businessSchema(res.locals.baseUrl)] });
});

// Pages removed when the service list and service area were narrowed.
app.get(['/services/landscaping', '/services/tree-services', '/services/landscaping/:town', '/services/tree-services/:town'], (req, res) => res.redirect(301, '/services'));
app.get('/service-areas/:town(chatham-ma|orleans-ma|eastham-ma|wellfleet-ma|truro-ma|provincetown-ma)', (req, res) => res.redirect(301, '/service-areas'));
app.get('/services/:service/:town(chatham-ma|orleans-ma|eastham-ma|wellfleet-ma|truro-ma|provincetown-ma)', (req, res) => res.redirect(301, '/services/' + req.params.service));
app.get('/articles/:slug(when-to-remove-a-tree-near-your-house|best-plants-cape-cod-salt-wind)', (req, res) => res.redirect(301, '/articles'));

app.get('/services', (req, res) => res.render('services', {
  title: `Services | ${site.name}`,
  description: `Hardscaping and masonry, and land clearing and site work, from ${site.name}, serving Cape Cod from Bourne to Harwich and Brewster.`
}));

app.get('/services/:service', (req, res, next) => {
  const service = content.serviceBySlug(req.params.service);
  if (!service) return next();
  res.render('service', {
    service, work: workFor(service.key, 6),
    title: `${service.name} on Cape Cod | ${site.name}`,
    description: `${service.summary} Serving Cape Cod from ${site.base}.`,
    schema: [content.faqSchema(service.faqs), content.crumbs(res.locals.baseUrl, [['Home', '/'], ['Services', '/services'], [service.name, `/services/${service.slug}`]])]
  });
});

app.get('/services/:service/:town', (req, res, next) => {
  const service = content.serviceBySlug(req.params.service);
  const town = content.townBySlug(req.params.town);
  if (!service || !town) return next();
  const page = content.serviceTown(service, town);
  res.render('service-town', {
    service, town, page, work: workFor(service.key, 3), title: page.title, description: page.description,
    schema: [content.faqSchema(page.faqs), content.crumbs(res.locals.baseUrl, [['Home', '/'], [service.name, `/services/${service.slug}`], [town.name, `/services/${service.slug}/${town.slug}`]])]
  });
});

app.get('/service-areas', (req, res) => res.render('areas', {
  title: `Service Areas on Cape Cod | ${site.name}`,
  description: `${site.name} works from Bourne and Falmouth out to Harwich and Brewster. Find your town.`
}));

app.get('/service-areas/:town', (req, res, next) => {
  const town = content.townBySlug(req.params.town);
  if (!town) return next();
  res.render('town', {
    town, near: town.near.map(content.townBySlug),
    title: `Hardscaping, Masonry & Land Clearing in ${town.name}, MA | ${site.name}`,
    description: `Patios, walls, masonry and land clearing in ${town.name}, MA, including ${content.list(town.villages.slice(0, 3))}. Request a free quote from ${site.name}.`,
    schema: [content.crumbs(res.locals.baseUrl, [['Home', '/'], ['Service Areas', '/service-areas'], [town.name, `/service-areas/${town.slug}`]])]
  });
});

app.get('/articles', async (req, res) => res.render('articles', {
  posts: await articles.all(),
  title: `Articles & Advice for Cape Cod Properties | ${site.name}`,
  description: 'Practical advice on patios, walls, masonry and land clearing for Cape Cod homeowners.'
}));

app.get('/articles/:slug', async (req, res, next) => {
  const all = await articles.all();
  const post = all.find((a) => a.slug === req.params.slug);
  if (!post) return next();
  res.render('article', {
    post, service: content.serviceBySlug(post.service), more: all.filter((a) => a.slug !== post.slug).slice(0, 3),
    title: `${post.title} | ${site.name}`, description: post.excerpt || '',
    schema: [{
      '@context': 'https://schema.org', '@type': 'Article', headline: post.title, description: post.excerpt,
      datePublished: post.date.toISOString(), author: { '@type': 'Organization', name: site.name },
      publisher: { '@type': 'Organization', name: site.name }, mainEntityOfPage: res.locals.canonical
    }]
  });
});

app.get('/about', (req, res) => res.render('about', {
  title: `About ${site.name} | ${site.base}, Cape Cod`,
  description: `${site.name} is a locally owned hardscaping and land clearing contractor based in ${site.base}, MA, serving Cape Cod.`
}));

app.get('/contact', (req, res) => res.render('contact', {
  title: `Request a Free Quote | ${site.name}`,
  description: `Tell ${site.name} about your patio, wall, masonry or clearing project and get a written quote.`,
  error: req.query.error || '', prefill: { service: req.query.service || '', town: req.query.town || '' }
}));

app.get('/our-work', (req, res) => res.render('work', {
  projects, videos, cats: [...new Set(projects.map((p) => p.cat))],
  title: `Our Work: Patios, Walls, Walkways & Site Work on Cape Cod | ${site.name}`,
  description: `Photos of real ${site.name} jobs: bluestone and paver patios, fieldstone walls, granite steps, cobblestone aprons, fireplaces, clearing and stump removal.`
}));

app.get('/estimate', (req, res) => res.render('estimate', {
  quote,
  title: `Instant Estimate: Patios, Walkways, Walls & Land Clearing | ${site.name}`,
  description: `Get a ballpark price range in seconds for a patio, walkway, retaining wall or land clearing job on Cape Cod from ${site.name}.`
}));

app.get('/thank-you', (req, res) => res.render('thanks', { title: `Thank You | ${site.name}`, noindex: true }));

// ---------- Lead form ----------
app.post('/api/lead', async (req, res) => {
  const b = req.body || {};
  if (b.company) return res.redirect('/thank-you'); // honeypot: bots fill this hidden field
  const lead = {
    name: String(b.name || '').trim().slice(0, 120),
    phone: String(b.phone || '').trim().slice(0, 40),
    email: String(b.email || '').trim().slice(0, 160),
    town: String(b.town || '').trim().slice(0, 80),
    service: String(b.service || '').trim().slice(0, 80),
    message: String(b.message || '').trim().slice(0, 2000),
    page: String(b.page || '').trim().slice(0, 300),
    estimate: String(b.estimate || '').trim().slice(0, 400)
  };
  if (!lead.name || (!lead.phone && !lead.email)) return res.redirect('/contact?error=1');
  let forwarded = false;
  if (ghl.enabled()) {
    try { forwarded = !!(await ghl.createLead(lead, res.locals.baseUrl)); }
    catch (e) { console.error('[lead] GHL failed', e.message, '| Lead kept here so it is not lost:', JSON.stringify(lead)); }
  } else {
    console.log('[lead] GHL_API_KEY not set. Lead:', JSON.stringify(lead));
  }
  if (db.pool) {
    try {
      await db.pool.query('INSERT INTO shea_leads (name, phone, email, town, service, message, page, forwarded) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
        [lead.name, lead.phone, lead.email, lead.town, lead.service, lead.message, lead.page, forwarded]);
    } catch (e) { console.error('[lead] save failed', e.message); }
  }
  await analytics.record(req, { type: 'lead', path: lead.page || '/contact', label: lead.service, referrer: '' });
  res.redirect('/thank-you');
});

// ---------- Tracking beacon ----------
app.post('/t', express.text({ type: '*/*', limit: '5kb' }), async (req, res) => {
  let b = req.body;
  if (typeof b === 'string') { try { b = JSON.parse(b); } catch { b = {}; } }
  if (b && b.type !== 'lead') await analytics.record(req, { type: b.type, path: b.path, label: b.label, referrer: b.ref });
  res.status(204).end();
});

// ---------- Report + article automation (protected by ADMIN_KEY) ----------
app.get('/admin/report', async (req, res) => {
  if (!adminOk(req)) return res.status(401).send('Unauthorized');
  const day = /^\d{4}-\d{2}-\d{2}$/.test(req.query.date || '') ? req.query.date : analytics.etDay(new Date());
  const r = await report.build(day);
  if (req.query.format === 'json') return res.json(r);
  res.render('admin-report', { r, key: req.query.key || '', title: 'Traffic report', noindex: true, persistent: db.enabled });
});

app.post('/api/report/send', async (req, res) => {
  if (!adminOk(req)) return res.status(401).json({ error: 'Unauthorized' });
  try { const out = await report.send(req.body && req.body.date); res.json({ sent: out.sent, status: out.status, subject: out.report.subject }); }
  catch (e) { res.status(500).json({ error: e.message }); }
});

app.post('/api/articles', async (req, res) => {
  if (!adminOk(req)) return res.status(401).json({ error: 'Unauthorized' });
  try { const slug = await articles.save(req.body || {}); res.json({ ok: true, url: `${res.locals.baseUrl}/articles/${slug}` }); }
  catch (e) { res.status(400).json({ error: e.message }); }
});

app.post('/api/articles/generate', async (req, res) => {
  if (!adminOk(req)) return res.status(401).json({ error: 'Unauthorized' });
  try { const slug = await articles.generateNext(); res.json({ ok: true, url: `${res.locals.baseUrl}/articles/${slug}` }); }
  catch (e) { res.status(400).json({ error: e.message }); }
});

// ---------- SEO plumbing ----------
app.get('/robots.txt', (req, res) => res.type('text/plain').send(`User-agent: *\nAllow: /\nDisallow: /admin\nDisallow: /api\nDisallow: /thank-you\nSitemap: ${res.locals.baseUrl}/sitemap.xml\n`));

app.get('/sitemap.xml', async (req, res) => {
  const urls = ['/', '/services', '/service-areas', '/our-work', '/estimate', '/articles', '/about', '/contact'];
  services.forEach((s) => urls.push(`/services/${s.slug}`));
  towns.forEach((t) => urls.push(`/service-areas/${t.slug}`));
  services.forEach((s) => towns.forEach((t) => urls.push(`/services/${s.slug}/${t.slug}`)));
  const posts = await articles.all();
  const xml = urls.map((u) => `<url><loc>${res.locals.baseUrl}${u}</loc></url>`)
    .concat(posts.map((p) => `<url><loc>${res.locals.baseUrl}/articles/${p.slug}</loc><lastmod>${p.date.toISOString().slice(0, 10)}</lastmod></url>`)).join('');
  res.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${xml}</urlset>`);
});

app.get('/healthz', (req, res) => res.json({ ok: true, db: db.enabled, ghl: ghl.enabled() }));

app.use((req, res) => res.status(404).render('404', { title: `Page Not Found | ${site.name}`, noindex: true }));
app.use((err, req, res, next) => { console.error(err); res.status(500).send('Something went wrong. Please try again.'); });

// ---------- Schedules (Eastern time) ----------
// Weekly report every Monday at 7:00 AM covering the previous seven days.
cron.schedule(process.env.REPORT_CRON || '0 7 * * 1', () => report.send().catch((e) => console.error('[report]', e.message)), { timezone: 'America/New_York' });
// One new article every Tuesday at 9:00 AM, when an Anthropic key and database are present.
cron.schedule(process.env.ARTICLE_CRON || '0 9 * * 2', () => {
  if (!process.env.ANTHROPIC_API_KEY || !db.enabled) return;
  articles.generateNext().catch((e) => console.error('[articles]', e.message));
}, { timezone: 'America/New_York' });

// Backfilled articles, oldest first, one a week leading up to the weekly schedule.
const BACKFILL_DATES = ['2026-09-29', '2026-10-13', '2026-10-20', '2026-11-10', '2026-11-17', '2026-11-24', '2026-12-01', '2026-12-08'];

const port = process.env.PORT || 3000;
db.init().catch((e) => console.error('[db] init failed', e.message)).finally(() => {
  app.listen(port, () => console.log(`${site.name} site listening on ${port}`));
  articles.backfill(BACKFILL_DATES).catch((e) => console.error('[articles] backfill', e.message));
});
