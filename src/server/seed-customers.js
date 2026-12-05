import { readFileSync } from 'node:fs';
// Bootstrap fixtures only. DuckDB owns all customers and assignments after initialization.
export function demoCustomers() {
  return JSON.parse(readFileSync(new URL('./data/demo-customers.json',import.meta.url),'utf8'));
}
