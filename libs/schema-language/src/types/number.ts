import { Schema, Type } from '@gorchestra/schema'

export type NumberAuthoring = () => Schema<number>

export const numberType: Type<NumberAuthoring> = Type.from<NumberAuthoring>({
	label: 'Number',
	compile: () =>
		Schema.from<number>((value) =>
			typeof value === 'number' && Number.isFinite(value)
				? { valid: true, value }
				: { valid: false, errors: [{ path: [], messages: ['Must be a finite number'] }] },
		),
})

if (import.meta.vitest) {
	const { expect, it } = import.meta.vitest

	it('accepts finite numbers and rejects non-numbers and infinities', () => {
		const number = numberType.compile()
		expect(number.validate(4)).toEqual({ valid: true, value: 4 })
		expect(number.validate(Infinity)).toMatchObject({ valid: false })
		expect(number.validate('4')).toMatchObject({ valid: false })
	})
}
