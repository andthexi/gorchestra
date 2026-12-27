export type Order = -1 | 0 | 1
export type OrderFn<Value> = (left: Value, right: Value) => Order
