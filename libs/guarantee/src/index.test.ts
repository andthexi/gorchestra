import { expect, expectTypeOf, it } from 'vitest'

import { Bound } from './bound.js'
import { DomainEffect } from './domain-effect.js'
import type { DomainKnowledge } from './domain-effect.js'
import { Domain } from './domain.js'
import { Guarantee } from './guarantee.js'
import * as facade from './index.js'
import { Interval } from './interval.js'
import type { Order, OrderFn } from './order.js'

it('exposes the owning building blocks and public knowledge types', () => {
	expect({ ...facade }).toEqual({ Bound, DomainEffect, Domain, Guarantee, Interval })
	expectTypeOf<facade.Order>().toEqualTypeOf<Order>()
	expectTypeOf<facade.OrderFn<number>>().toEqualTypeOf<OrderFn<number>>()
	expectTypeOf<facade.DomainKnowledge<number>>().toEqualTypeOf<DomainKnowledge<number>>()
})
