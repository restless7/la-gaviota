const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const REPO_ROOT = path.resolve(__dirname, '..');

function loadTsModule(relativePath, mocks = {}) {
  const fullPath = path.join(REPO_ROOT, relativePath);
  const source = fs.readFileSync(fullPath, 'utf8');
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const mod = { exports: {} };
  const customRequire = (id) => {
    if (mocks[id]) return mocks[id];
    if (id.startsWith('@/')) {
      const target = id.slice(2);
      if (mocks[target]) return mocks[target];
      const candidates = [
        target,
        `${target}.ts`,
        `${target}.tsx`,
        `${target}.js`,
        `${target}/index.ts`,
        `${target}/index.js`,
      ];
      for (const candidate of candidates) {
        if (fs.existsSync(path.join(REPO_ROOT, candidate))) {
          return loadTsModule(candidate, mocks);
        }
      }
    }
    return require(id);
  };
  const fn = new Function('module', 'exports', 'require', '__dirname', '__filename', compiled);
  fn(mod, mod.exports, customRequire, path.dirname(fullPath), fullPath);
  return mod.exports;
}

test('Promotions: Launch posters exist in public/PROMOTIONS', () => {
  const posters = [
    'descuento-15-lanzamiento.jpg',
    'descuento-25-lanzamiento.jpg',
    'descuento-35-lanzamiento.jpg',
    'descuento-15-lanzamiento-v2.jpg',
    'descuento-25-lanzamiento-v2.jpg',
    'descuento-35-lanzamiento-v2.jpg',
  ];
  for (const poster of posters) {
    const full = path.join(REPO_ROOT, 'public/PROMOTIONS', poster);
    assert.ok(fs.existsSync(full), `Poster ${poster} must exist in public/PROMOTIONS`);
    assert.ok(fs.statSync(full).size > 50000, `Poster ${poster} must have valid content`);
  }
});

test('Promotions: calculateDiscount computes 5%, 10%, 15% launch discount tiers', () => {
  const { calculateDiscount } = loadTsModule('src/lib/server/promotions.ts', {
    'server-only': {},
    '@/src/lib/server/authorization': { requireCapability: async () => ({}), getActor: async () => ({}) },
    '@/src/lib/server/database': { getServerDatabase: () => ({}), getPublicDatabase: () => ({}) },
    './database': { getPublicDatabase: () => ({}) },
    '@/src/lib/audit': { logAdminAction: async () => {} },
    'next/cache': { revalidatePath: () => {} },
  });

  const launchPromo = {
    id: 'launch-test',
    code: 'LANZAMIENTO_WEB',
    name: 'Gran Lanzamiento',
    headline: 'Descuentos por 1 semana',
    is_active: true,
    starts_at: new Date(Date.now() - 3600000).toISOString(),
    ends_at: new Date(Date.now() + 7 * 86400000).toISOString(),
    tier_rules: [
      { minSubtotal: 100000, discountPercent: 5, badge: '5% OFF', label: '5% OFF', description: '' },
      { minSubtotal: 200000, discountPercent: 10, badge: '10% OFF', label: '10% OFF', description: '' },
      { minSubtotal: 300000, discountPercent: 15, badge: '15% OFF', label: '15% OFF', description: '' },
    ],
    applicable_tiers: ['Personas Naturales'],
    max_discount_cap: null,
  };

  // 1. Below 100k -> 0% discount, prompts for 100k
  const resBelow = calculateDiscount(80000, 'Personas Naturales', launchPromo);
  assert.equal(resBelow.hasDiscount, false);
  assert.equal(resBelow.discountAmount, 0);
  assert.equal(resBelow.nextTier.needed, 20000);
  assert.equal(resBelow.nextTier.nextPercent, 5);

  // 2. 120k -> 5% discount (6.000), prompts for 200k
  const res5 = calculateDiscount(120000, 'Personas Naturales', launchPromo);
  assert.equal(res5.hasDiscount, true);
  assert.equal(res5.discountPercent, 5);
  assert.equal(res5.discountAmount, 6000);
  assert.equal(res5.finalSubtotal, 114000);
  assert.equal(res5.nextTier.needed, 80000);
  assert.equal(res5.nextTier.nextPercent, 10);

  // 3. 240k -> 10% discount (24.000), prompts for 300k
  const res10 = calculateDiscount(240000, 'Personas Naturales', launchPromo);
  assert.equal(res10.hasDiscount, true);
  assert.equal(res10.discountPercent, 10);
  assert.equal(res10.discountAmount, 24000);
  assert.equal(res10.finalSubtotal, 216000);
  assert.equal(res10.nextTier.needed, 60000);
  assert.equal(res10.nextTier.nextPercent, 15);

  // 4. 350k -> 15% discount (52.500), maximum reached
  const res15 = calculateDiscount(350000, 'Personas Naturales', launchPromo);
  assert.equal(res15.hasDiscount, true);
  assert.equal(res15.discountPercent, 15);
  assert.equal(res15.discountAmount, 52500);
  assert.equal(res15.finalSubtotal, 297500);
  assert.equal(res15.nextTier, null);
});

test('Promotions: Time-frame sensitivity enforces exact 1-week window', () => {
  const { calculateDiscount } = loadTsModule('src/lib/server/promotions.ts', {
    'server-only': {},
    '@/src/lib/server/authorization': { requireCapability: async () => ({}), getActor: async () => ({}) },
    '@/src/lib/server/database': { getServerDatabase: () => ({}), getPublicDatabase: () => ({}) },
    './database': { getPublicDatabase: () => ({}) },
    '@/src/lib/audit': { logAdminAction: async () => {} },
    'next/cache': { revalidatePath: () => {} },
  });

  // Expired promo (ended yesterday)
  const expiredPromo = {
    id: 'launch-expired',
    is_active: true,
    starts_at: new Date(Date.now() - 8 * 86400000).toISOString(),
    ends_at: new Date(Date.now() - 86400000).toISOString(),
    tier_rules: [{ minSubtotal: 100000, discountPercent: 35, badge: '35% OFF' }],
    applicable_tiers: ['Personas Naturales'],
  };
  const resExpired = calculateDiscount(350000, 'Personas Naturales', expiredPromo);
  assert.equal(resExpired.hasDiscount, false);
  assert.equal(resExpired.discountAmount, 0);

  // Future promo (starts tomorrow)
  const futurePromo = {
    id: 'launch-future',
    is_active: true,
    starts_at: new Date(Date.now() + 86400000).toISOString(),
    ends_at: new Date(Date.now() + 8 * 86400000).toISOString(),
    tier_rules: [{ minSubtotal: 100000, discountPercent: 35, badge: '35% OFF' }],
    applicable_tiers: ['Personas Naturales'],
  };
  const resFuture = calculateDiscount(350000, 'Personas Naturales', futurePromo);
  assert.equal(resFuture.hasDiscount, false);
  assert.equal(resFuture.discountAmount, 0);
});

test('Checkout Integration: quoteCheckout and assertOrderWrite honor promotional discount', () => {
  const { quoteCheckout, assertOrderWrite } = loadTsModule('src/lib/checkoutValidation.ts');

  const products = [
    { id: 'p1', name: 'Manzanas', is_active: true, stock_quantity: 100, price_retail: 10000, price_micro: 8000, price_restaurant: 7000 },
    { id: 'p2', name: 'Aguacates', is_active: true, stock_quantity: 100, price_retail: 20000, price_micro: 18000, price_restaurant: 16000 },
  ];

  // Subtotal: 10 * 10.000 + 10 * 20.000 = 300.000 COP
  const lines = [
    { productId: 'p1', quantity: 10 },
    { productId: 'p2', quantity: 10 },
  ];

  // Apply 35% discount = 105.000 COP discount.
  // Discounted subtotal = 195.000 COP. Delivery in Bucaramanga (>50k) = 0 COP. Total = 195.000 COP.
  const quote = quoteCheckout(lines, products, 'Personas Naturales', 'Bucaramanga', false, 105000, '35% OFF');

  assert.equal(quote.subtotal, 300000);
  assert.equal(quote.discountAmount, 105000);
  assert.equal(quote.deliveryCost, 0);
  assert.equal(quote.totalAmount, 195000);

  // assertOrderWrite must accept discounted total: subtotal(300k) - discount(105k) <= total(195k)
  const items = [
    { product_id: 'p1', quantity: 10, price_at_purchase: 10000 },
    { product_id: 'p2', quantity: 10, price_at_purchase: 20000 },
  ];
  assert.doesNotThrow(() => {
    assertOrderWrite(195000, items, 105000);
  });

  // Reject fraudulent discount mismatch where client tries to pay less than authorized
  assert.throws(() => {
    assertOrderWrite(150000, items, 105000); // 300k - 105k = 195k, but client passed 150k!
  }, /Total inconsistente/);
});

test('Wompi checkout passes discount_amount to createOrder to prevent Total inconsistente', () => {
  const wompiSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/actions/wompi.ts'), 'utf8');
  assert.match(wompiSrc, /discount_amount:\s*checkout\.discountAmount\s*\|\|\s*0/);
});
