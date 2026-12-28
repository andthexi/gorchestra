import { Argument } from '@gorchestra/schema'

export const errMessage = Argument.string({ optional: true, label: 'Error' })

export const literalValue = Argument.literal({ label: 'Expected value' })
export type LiteralValue = typeof literalValue.valueType

export const literalValues = Argument.list(literalValue, { label: 'Allowed values' })
