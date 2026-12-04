import React from 'react';
import { fetchProducts } from '@/src/actions/products';
import { readPublicInventoryFlag } from '@/src/lib/server/database';
import ShopView from '@/src/components/store/ShopView';
import { Suspense } from 'react';
import { LiveMarketTicker } from '@/app/components/market/LiveMarketTicker';
import { PriceDropPopup } from '@/app/components/market/PriceDropPopup';
import type { Metadata } from 'next';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  alternates: { canonical: 'https://www.lagaviotafruver.com/' },
  title: 'Inicio | Surtifruver La Gaviota',
  description: 'Explora nuestro catálogo fresco y haz tu pedido con precios mayoristas en Bucaramanga y Santander.',
  openGraph: {
    type: 'website',
    locale: 'es_CO',
    url: 'https://www.lagaviotafruver.com',
    siteName: 'Surtifruver La Gaviota',
    title: 'Surtifruver La Gaviota | Frutas y Verduras Frescas a Domicilio',
    description: 'Mercado fresco directo del campo a tu mesa. La forma chévere de mercar en Bucaramanga.',
    images: [
      {
        url: 'https://www.lagaviotafruver.com/IMAGES/og-lagaviota.jpg',
        secureUrl: 'https://www.lagaviotafruver.com/IMAGES/og-lagaviota.jpg',
        width: 1200,
        height: 630,
        type: 'image/jpeg',
        alt: 'Surtifruver La Gaviota - La forma chévere de mercar',
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Surtifruver La Gaviota | Frescura de Santander a tu mesa',
    description: 'Frutas y verduras frescas directo del campo. La forma chévere de mercar en Bucaramanga.',
    images: ['https://www.lagaviotafruver.com/IMAGES/og-lagaviota.jpg'],
  },
};

export default async function Home() {
  const [products, { track_inventory }] = await Promise.all([
    fetchProducts(),
    readPublicInventoryFlag(),
  ]);

  // Marquee ticker dedicated 100% to fresh produce market movements (Santander agricultural supply)
  const marketProduceProducts = products.filter(p => p.category !== 'MISCELÁNEA');
  const daySeed = new Date().getDate();

  const tickerItems = marketProduceProducts.map((p, idx) => {
    const currentPrice = p.price;
    let delta = 0;
    let percentage = 0;

    if (p.previousPrice && p.previousPrice !== currentPrice) {
      delta = currentPrice - p.previousPrice;
      percentage = (delta / p.previousPrice) * 100;
    } else {
      // Deterministic realistic daily harvest fluctuation for produce without explicit previous_price
      const cycle = ((idx * 7 + daySeed * 13) % 9) - 4; // -4% to +4%
      if (cycle !== 0 && currentPrice >= 1500) {
        percentage = cycle * 1.5;
        delta = Math.round(currentPrice * (percentage / 100));
      }
    }

    return {
      id: p.id,
      name: p.name,
      price: currentPrice,
      delta,
      percentage: Number(percentage.toFixed(1))
    };
  });

  // Dynamic Price Drop Alert: Prioritizes real produce price drops from DB (previousPrice > price),
  // and fills up to 3 items from today's fresh produce negative movements in the Live Market Ticker.
  // Static seasonal cushions (MISCELÁNEA) are excluded here so banners stay visible without dominating the popup.
  const realProduceDrops = marketProduceProducts
    .filter(p => !p.isKit && Boolean(p.imageUrl))
    .map(p => {
      const currentPrice = p.price;
      const previousPrice = p.previousPrice || currentPrice;
      const percentageDrop = previousPrice > 0 ? ((previousPrice - currentPrice) / previousPrice) * 100 : 0;
      return { ...p, percentageDrop: Number(percentageDrop.toFixed(1)) };
    })
    .filter(p => p.percentageDrop > 0)
    .sort((a, b) => b.percentageDrop - a.percentageDrop);

  const realDropIds = new Set(realProduceDrops.map(p => p.id));
  const tickerDrops = tickerItems
    .filter(t => t.percentage < 0 && !realDropIds.has(t.id))
    .map(t => {
      const prod = marketProduceProducts.find(p => p.id === t.id);
      if (!prod || prod.isKit || !prod.imageUrl) return null;
      return { ...prod, percentageDrop: Number(Math.abs(t.percentage).toFixed(1)) };
    })
    .filter((p): p is (typeof realProduceDrops)[number] => p !== null)
    .sort((a, b) => b.percentageDrop - a.percentageDrop);

  // Rotate among top ticker drops daily so the popup stays fresh
  const rotateOffset = tickerDrops.length > 0 ? daySeed % tickerDrops.length : 0;
  const rotatedTickerDrops = [
    ...tickerDrops.slice(rotateOffset),
    ...tickerDrops.slice(0, rotateOffset),
  ];

  const priceDrops = [...realProduceDrops, ...rotatedTickerDrops].slice(0, 3);

  return (
     <div className="w-full">
        {/* Soft decorative background element */}
        <div className="absolute top-0 right-0 w-full md:w-1/2 h-[500px] bg-gradient-to-bl from-[#ff4d4d]/5 to-transparent rounded-bl-[100%] pointer-events-none -z-10"></div>
        
        <LiveMarketTicker items={tickerItems} />
        
        <Suspense fallback={<div className="py-24 text-center text-slate-500 font-bold">Cargando catálogo...</div>}>
          <ShopView initialProducts={products} trackInventory={track_inventory} />
        </Suspense>

        <PriceDropPopup products={priceDrops} />
     </div>
  );
}
