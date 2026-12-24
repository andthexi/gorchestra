import { Argument, Language, Schema, Type } from '@gorchestra/schema'
import type { Validator } from '@gorchestra/schema'

export type BoxAuthoring = <Value>(child: Schema<Value>) => Schema<{ value: Value }>

export const boxType: Type<BoxAuthoring> = Type.from<BoxAuthoring>({
	label: 'Box',
	arguments: [Argument.schema({ label: 'Value schema' })],
	compile:
		<Value>(child: Schema<Value>): Validator<{ value: Value }> =>
		(value) => {
			if (value === null || typeof value !== 'object' || Array.isArray(value) || !Object.hasOwn(value, 'value'))
				return { valid: false, errors: [{ path: [], messages: ['Must be a box'] }] }

			const box = value as { value: unknown }
			const result = Reflect.apply(child.validate, child, [box.value])
			if (!result.valid)
				return {
					valid: false,
					errors: result.errors.map((error) => ({ ...error, path: ['value', ...error.path] })),
				}
			return { valid: true, value: box as { value: Value } }
		},
})

if (import.meta.vitest) {
	const { expect, it } = import.meta.vitest

	it('validates a boxed value and prefixes child errors', () => {
		const child = Schema.from<string>('child', (value) =>
			typeof value === 'string'
				? { valid: true, value }
				: { valid: false, errors: [{ path: [], messages: ['Must be text'] }] },
		)
		const box = Language.from({ types: { box: boxType }, codecs: {} })
			.compile()
			.box(child)
		expect(box.validate({ value: 2 })).toEqual({
			valid: false,
			errors: [{ path: ['value'], messages: ['Must be text'] }],
		})
		expect(box.validate({})).toMatchObject({ valid: false })
	})
}
