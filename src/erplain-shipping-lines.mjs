// Erplain's explicitly typed charges and global discounts belong to commercial
// totals. A missing variant on any other row still requires validation.
const commercialTypes=new Set(['shipping_cost','global_discount']);
export const shippingProductLines=lines=>(lines||[]).filter(line=>line.variant||!commercialTypes.has(line.type));
