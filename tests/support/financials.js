export const cik = '0000000123';
const start = '2023-10-01';
const ends = ['2023-12-31', '2024-03-31', '2024-06-30', '2024-09-30'];
const filed = ['2024-01-30', '2024-04-30', '2024-07-30', '2024-11-01'];
export function fact(val, start, end, filed, form = '10-Q', seq = 1) {
  return { val, ...(start ? { start } : {}), end, filed, form, accn: `0000000123-24-${String(seq).padStart(6, '0')}` };
}
const series = values => ({ units: { USD: values.map((v, i) => fact(v, start, ends[i], filed[i], i === 3 ? '10-K' : '10-Q', i + 1)) } });
export function companyFactsFixture() {
  return { cik: 123, facts: { 'us-gaap': {
    Revenues: series([100, 240, 410, 600]), OperatingIncomeLoss: series([20, 35, 60, 88]), NetIncomeLoss: series([10, 22, 35, 50]),
    NetCashProvidedByUsedInOperatingActivities: series([15, 37, 59, 85]), PaymentsToAcquirePropertyPlantAndEquipment: series([4, 9, 15, 22]),
    Assets: { units: { USD: [fact(1800, null, ends[3], filed[3], '10-K', 4)] } }
  } } };
}
