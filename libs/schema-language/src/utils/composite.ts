import type {
	Runnable,
	Schema,
	SchemaDescription,
	ValidationContext,
	ValidationPath,
	ValidationPathError,
	ValidationResult,
} from '@gorchestra/schema'
import { Argument } from '@gorchestra/schema'

export type ChildSchema =
	| Schema<unknown, Record<never, never>, false>
	| Schema<unknown, Record<never, never>, true>
	| Schema<unknown, Record<never, never>, boolean>
export const childArgument = Argument.schema<unknown, boolean>() as unknown as Argument<ChildSchema, SchemaDescription>

export type Child = { schema: ChildSchema; value: unknown; path: ValidationPath }

export function collectChildren<Value, Mode extends boolean>(
	ctx: ValidationContext<Mode>,
	children: readonly Child[],
	createValue: (values: unknown[]) => Value,
): Mode extends true ? Promise<ValidationResult<Value>> : ValidationResult<Value> {
	const values: unknown[] = new Array(children.length)
	const errors: ValidationPathError[] = []
	let failed = false
	let progress = ctx.map<void, void>(undefined, () => undefined)
	for (const [index, child] of children.entries()) {
		progress = ctx.map<void, void>(progress, () =>
			ctx.map<ValidationResult<unknown>, void>(
				ctx.run(child.schema as Runnable<unknown, false>, child.value),
				(result) => {
					switch (result.valid) {
						case true:
							values[index] = result.value
							break
						case false:
							failed = true
							for (const error of result.error.errors)
								errors.push({ path: [...child.path, ...error.path], messages: error.messages })
							break
						default:
							throw new Error('Invalid child validator result')
					}
				},
			),
		)
	}
	return ctx.map<void, ValidationResult<Value>>(progress, () =>
		failed ? ctx.invalid(errors) : ctx.valid(createValue(values)),
	)
}

if (import.meta.vitest) {
	const { expect, it } = import.meta.vitest
	const { ValidationContext } = await import('@gorchestra/schema')
	const { stringType } = await import('../types/string/index.js')
	const { numberType } = await import('../types/number/index.js')
	const string = stringType.use('string')()
	const number = numberType.use('number')()

	it('constructs a parent from ordered validated child outputs', () => {
		const result = collectChildren(
			new ValidationContext(false),
			[
				{ schema: string, value: 'Ada', path: ['name'] },
				{ schema: number, value: 37, path: ['age'] },
			],
			([name, age]) => ({ name, age }),
		)
		expect(result).toEqual({ valid: true, value: { name: 'Ada', age: 37 } })
	})

	it('prefixes and collects failed child paths without constructing a parent', () => {
		const result = collectChildren(
			new ValidationContext(false),
			[
				{ schema: string, value: 37, path: ['name'] },
				{ schema: number, value: 'Ada', path: ['age'] },
			],
			() => {
				throw new Error('Failed children cannot construct a parent')
			},
		)
		expect(result).toMatchObject({
			valid: false,
			error: {
				errors: [
					{ path: ['name'], messages: ['is not a string'] },
					{ path: ['age'], messages: ['is not a number'] },
				],
			},
		})
	})

	it('constructs an empty parent when no children are declared', () => {
		expect(collectChildren(new ValidationContext(false), [], (values) => values)).toEqual({
			valid: true,
			value: [],
		})
	})
}
