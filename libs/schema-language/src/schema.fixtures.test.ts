import { Schema, ValidationContext, Validator } from '@gorchestra/schema'
import type { ValidationPathError, ValidationResult, ValidatorFn } from '@gorchestra/schema'
import { expect } from 'vitest'

export function syncSchema<Value>(type: string, validate: ValidatorFn<Value, false>) {
	return Schema.from({ type, validator: new Validator<Value, [], false>(() => validate, false), arguments: [] })
}

export function capabilityInputs() {
	const sync = syncSchema<string>('sync', (value, ctx) => ctx.valid(String(value)))
	const deferred = Schema.from({
		type: 'deferred',
		validator: new Validator<string, [], true>(() => (value, ctx) => ctx.valid(String(value)), true),
		arguments: [],
	})
	const uncertain: Schema<string, Record<never, never>, boolean> = deferred
	return { sync, deferred, uncertain }
}

export function invalidResult(errors: ValidationPathError[]) {
	return new ValidationContext(false).invalid(errors)
}

export function protectedArrayFixture(protect: (value: unknown[]) => unknown) {
	let reads = 0
	const metadata = Symbol('metadata')
	const submitted: unknown[] = []
	Object.setPrototypeOf(submitted, { inheritedIndex: 'ignored' })
	Object.defineProperty(submitted, '0', {
		get: () => ((reads += 1) === 1 ? ' first ' : 'changed on repeat'),
		enumerable: false,
		configurable: true,
	})
	Object.defineProperty(submitted, '1', {
		value: ' second ',
		writable: true,
		enumerable: true,
		configurable: true,
	})
	Object.defineProperty(submitted, 'extra', { value: 'discarded', enumerable: false })
	Object.defineProperty(submitted, 'visible', { value: 'extra', enumerable: true })
	Object.defineProperty(submitted, metadata, { value: 'symbol', enumerable: false })
	protect(submitted)
	return {
		submitted,
		assertPlainOutput(result: ValidationResult<unknown[]>) {
			expect(result.valid).toBe(true)
			expect(reads).toBe(1)
			if (!result.valid) throw new Error('Expected transformed array')
			expect(result.value).not.toBe(submitted)
			expect(Object.getPrototypeOf(result.value)).toBe(Array.prototype)
			expect(Reflect.ownKeys(result.value)).toEqual(['0', '1', 'length'])
			expect(Object.getOwnPropertyDescriptor(result.value, '0')).toEqual({
				value: 'first',
				writable: true,
				enumerable: true,
				configurable: true,
			})
			expect(Reflect.has(result.value, 'inheritedIndex')).toBe(false)
			expect(Object.isExtensible(result.value)).toBe(true)
			expect(Object.getOwnPropertyDescriptor(submitted, '0')?.get !== undefined).toBe(true)
			expect(Object.hasOwn(submitted, 'extra')).toBe(true)
			expect(Object.hasOwn(submitted, metadata)).toBe(true)
			expect(Object.isExtensible(submitted)).toBe(false)
		},
	}
}
