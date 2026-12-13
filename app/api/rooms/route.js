import { NextResponse } from 'next/server';
import { getConfig } from '../../../lib/config.js';
import { fetchProducts, fetchProductByHandle } from '../../../lib/shopify.js';
import { buildRooms } from '../../../lib/rules.js';
import { buildPrompt } from '../../../lib/promptBuilder.js';

export async function POST(request) {
  try {
    const body = await request.json().catch(() => ({}));
    const filters = body?.filters ?? {};

    const config = getConfig();

    const products = await fetchProducts(config);

    if (products.length === 0) {
      return NextResponse.json(
        { error: 'No qualifying products found. Check your vendor filter and inventory settings.' },
        { status: 404 }
      );
    }

    // Resolve featured product handles → full product objects
    if (filters.featuredProducts?.length > 0) {
      const resolved = [];
      for (const handle of filters.featuredProducts) {
        const featured = await fetchProductByHandle(handle);
        if (!featured) {
          return NextResponse.json(
            { error: `Product not found for handle "${handle}". Check the handle in your Shopify admin URL.` },
            { status: 404 }
          );
        }
        resolved.push(featured);
      }
      filters.featuredProducts = resolved;
    }

    const rooms = buildRooms(products, config, filters);

    if (rooms.length === 0) {
      return NextResponse.json(
        { error: 'No valid room combinations could be built. Check productTypeCombinations in config.json.' },
        { status: 404 }
      );
    }

    const maxImages = config.maxImagesPerProduct ?? 3;

    const mapProduct = (p) => ({
      id: p.id,
      title: p.title,
      handle: p.handle,
      productType: p.productType,
      materials: p.materials,
      dimensions: p.dimensions,
      // Accessories send fewer reference photos so the furniture keeps most of the 14 slots
      images: p.images.slice(0, p.accessory ? Math.min(2, maxImages) : maxImages),
      ...(p.accessory && { accessory: true }),
      ...(p.offStyle && { offStyle: true, designStyles: p.designStyles }),
    });

    const accessoriesList = config.accessories || [];
    const twistAvoid = new Set(); // no two rooms in a run get the same signature detail
    const setAvoid = new Set(); // ...or the same surreal set

    const result = await Promise.all(rooms.map(async (room) => {
      const { prompt, scene, itemList } = await buildPrompt(room, filters, accessoriesList, twistAvoid, setAvoid);
      return {
        style: room.style,
        ...(room.blend && { blend: room.blend }),
        combinationName: room.combinationName,
        score: room.score,
        prompt,
        scene,    // raw CSV fields — null if CSV was unavailable
        itemList, // product description string for client-side re-assembly
        products: room.products.map((p, i) => ({
          ...mapProduct(p),
          alternatives: (room.alternatives?.[i] || []).map(mapProduct),
        })),
      };
    }));

    return NextResponse.json(result);
  } catch (err) {
    console.error('[/api/rooms]', err);
    return NextResponse.json(
      { error: err.message },
      { status: 500 }
    );
  }
}
