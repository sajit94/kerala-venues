// Sample venues so the site works before you run the real ingest. Names/places are placeholders.
// Usage: npm run seed:sample            (production D1)
//        npm run seed:sample -- --local (local dev D1)
import { execute, sql } from './d1.js';

const S = [
  ['Sample Toddy Shop', 'TODDY_SHOP', 9.95, 76.32, 'Kumbalangi road', 'YES'],
  ['Sample Bar & Grill', 'BAR', 9.9658, 76.2421, 'Fort Kochi', 'YES'],
  ['Sample BEVCO Outlet', 'BEVCO', 9.9816, 76.2999, 'Ernakulam', 'TAKEAWAY'],
  ['Sample Premium BEVCO', 'PREMIUM_BEVCO', 9.9312, 76.2673, 'Kochi', 'TAKEAWAY'],
  ['Sample Pub', 'PUB', 9.96, 76.29, 'Panampilly Nagar', 'YES'],
  ['Sample Cafe', 'CAFE', 9.9577, 76.2594, 'Mattancherry', 'NO'],
  ['Sample Beach Bar', 'BAR', 8.3988, 76.982, 'Kovalam', 'YES'],
  ['Sample Toddy Shop TVM', 'TODDY_SHOP', 8.4, 76.978, 'Kovalam road', 'YES'],
  ['Sample BEVCO Thampanoor', 'BEVCO', 8.4875, 76.9525, 'Thampanoor', 'TAKEAWAY'],
  ['Sample Cafe Kowdiar', 'CAFE', 8.519, 76.96, 'Kowdiar', 'NO'],
  ['Sample Bar Beach Road', 'BAR', 11.261, 75.768, 'Kozhikode', 'YES'],
  ['Sample BEVCO Mavoor Road', 'BEVCO', 11.2588, 75.7804, 'Kozhikode', 'TAKEAWAY'],
  ['Sample Toddy Shop Beypore', 'TODDY_SHOP', 11.17, 75.805, 'Beypore', 'YES'],
  ['Sample Resort Bar', 'BAR', 8.7379, 76.7163, 'Varkala', 'YES']
];

const statements = S.map(([name, type, lat, lng, address, serves], i) =>
  `INSERT INTO venues (osm_id, name, type, lat, lng, address, serves_alcohol, amenities, source)
   VALUES (${sql(`sample/${i + 1}`)}, ${sql(name)}, ${sql(type)}, ${sql(lat)}, ${sql(lng)}, ${sql(address)}, ${sql(serves)}, '[]', 'sample')
   ON CONFLICT(osm_id) DO UPDATE SET name = excluded.name, type = excluded.type, lat = excluded.lat, lng = excluded.lng,
     address = excluded.address, serves_alcohol = excluded.serves_alcohol, updated_at = CURRENT_TIMESTAMP;`);

execute(statements);
console.log(`Seeded ${S.length} sample venues.`);
