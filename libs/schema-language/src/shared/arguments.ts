import {
	type Runnable,
	type Schema,
	type SchemaDescription,
	type ValidationContext,
	type ValidationPath,
	type ValidationPathError,
	type ValidationResult,
} from '@gorchestra/schema'
import { Argument } from '@gorchestra/schema'

export const errMessage = Argument.string({ optional: true, label: 'Error' })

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
