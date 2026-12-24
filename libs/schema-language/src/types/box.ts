import { Argument, Language, Schema as SchemaInstance, Type } from '@gorchestra/schema'
import type { ValidationError, Validator } from '@gorchestra/schema'

import { collectChildren, prefixError } from './shared.js'

export type BoxAuthoring = <Value, Async extends boolean>(
	child: SchemaInstance<Value, unknown, Async>,
) => SchemaInstance<{ value: Value }, Record<never, never>, Async>

export const boxType: Type<BoxAuthoring> = Type.from<BoxAuthoring>({
	label: 'Box',
	arguments: [Argument.schema({ label: 'Value schema' })],
	compile:
		<Value, Async extends boolean>(
			child: SchemaInstance<Value, unknown, Async>,
		): Validator<{ value: Value }, false, Async> =>
		(value, execution) => {
			if (value === null || typeof value !== 'object' || Array.isArray(value) || !Object.hasOwn(value, 'value'))
				return { valid: false, errors: [{ path: [], messages: ['Must be a box'] }] }

			const box = value as { value: unknown }
			return collectChildren(
				execution,
				[
					{
						schema: child,
						value: box.value,
						path: (error: ValidationError) => prefixError('value', error).path,
					},
				],
				box as { value: Value },
			) as ReturnType<Validator<{ value: Value }, false, Async>>
		},
})

if (import.meta.vitest) {
	const { expect, it } = import.meta.vitest

	it('validates a boxed value and prefixes child errors', () => {
		const child = SchemaInstance.from<string>('child', (value) =>
			typeof value === 'string'
				? { valid: true, value }
				: { valid: false, errors: [{ path: [], messages: ['Must be text'] }] },
		)
		const box = Language.from({ box: boxType }).compile().box(child)
		expect(box.validate({ value: 2 })).toEqual({
			valid: false,
			errors: [{ path: ['value'], messages: ['Must be text'] }],
		})
		expect(box.validate({})).toMatchObject({ valid: false })
	})
}
