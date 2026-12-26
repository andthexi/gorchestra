import { Schema, ValidationContext, Validator } from '@gorchestra/schema'
import type { ValidationPathError, ValidatorFn } from '@gorchestra/schema'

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
