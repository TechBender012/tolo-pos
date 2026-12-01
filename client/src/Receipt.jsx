import { R, kg, dateTime } from './api.js';

/** Abridged SA tax invoice (for sales under R5 000). Prints at 80 mm. */
export function Receipt({ sale, settings }) {
  const s = settings || {};
  return (
    <div className="receipt">
      <img src="/tolo-logo.jpeg" alt="" className="receipt-logo" />
      <div className="receipt-center">
        <strong>{s.store_name || 'Tolo Butcher'}</strong>
        {s.store_address && <div>{s.store_address}</div>}
        {s.vat_number && <div>VAT No. {s.vat_number}</div>}
        <div className="receipt-title">TAX INVOICE{sale.status === 'voided' ? ' (VOIDED)' : ''}</div>
      </div>
      <div className="receipt-meta">
        <span>Invoice #{sale.invoice_number}</span><span>{dateTime(sale.created_at)}</span>
        <span>{sale.till_name}</span><span>Served by {sale.served_by_name}</span>
      </div>
      <div className="receipt-lines">
        {sale.lines.map((l) => (
          <div key={l.line_item_id} className="receipt-line">
            <div>{l.product_name}</div>
            <div className="receipt-sub">
              <span>{l.pricing_type === 'weight' ? `${kg(l.quantity)} × ${R(l.unit_price)}/kg` : `${Number(l.quantity)} × ${R(l.unit_price)}`}</span>
              <span>{R(l.line_total)}</span>
            </div>
          </div>
        ))}
      </div>
      <div className="receipt-totals">
        <div><span>TOTAL</span><strong>{R(sale.grand_total)}</strong></div>
        <div><span>VAT included (15%)</span><span>{R(sale.vat_total)}</span></div>
        <div><span>Paid by {sale.payment_method.toUpperCase()}</span><span>{R(sale.cash_tendered ?? sale.grand_total)}</span></div>
        {sale.payment_method === 'cash' && <div><span>Change</span><span>{R(sale.change_given)}</span></div>}
      </div>
      {s.receipt_footer && <div className="receipt-center receipt-foot">{s.receipt_footer}</div>}
    </div>
  );
}
