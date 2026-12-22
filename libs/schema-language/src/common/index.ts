import { Argument, Language, Rule, Type } from '@gorchestra/schema'
import type { AuthoredSchema, Infer, Schema, ValidationContext, ValidationResult } from '@gorchestra/schema'

const minimumLength = new Rule({
	label: 'Minimum length',
	arguments: [Argument.number({ label: 'Minimum' }), Argument.optional(Argument.string({ label: 'Error message' }))],
	validate: (value: string | readonly unknown[], [minimum, message]) =>
		value.length >= (minimum ?? 0) ? true : (message ?? 'Too short'),
})

type PrimitiveRules = typeof minimumRules
type EmptyRules = Record<never, never>
const minimumRules = { min: minimumLength }

const stringType = Type.primitive({
	label: 'String',
	rules: minimumRules,
	validate: (value: string): ValidationResult => (typeof value === 'string' ? true : 'Must be a string'),
})

const numberType = Type.primitive({
	label: 'Number',
	validate: (value: number): ValidationResult =>
		typeof value === 'number' && Number.isFinite(value) ? true : 'Must be a finite number',
})

const listType: Type<
	unknown[],
	[ReturnType<typeof Argument.schema>],
	PrimitiveRules,
	<Value>(element: Schema<Value>) => AuthoredSchema<Value[], PrimitiveRules>
> = Type.composite({
	label: 'List',
	arguments: [Argument.schema({ label: 'Element schema' })],
	rules: { min: minimumLength },
	validate: (value: readonly unknown[]): ValidationResult => (Array.isArray(value) ? true : 'Must be an array'),
	factory:
		(create) =>
		<Element>(element: Schema<Element>) => {
			const listValidation = (context: ValidationContext): ValidationResult => {
				for (const [index, item] of (context.value as readonly unknown[]).entries()) {
					const result = Reflect.apply(element.validate, element, [item])
					if (!result.valid) context.collectErrors(result.errors, index)
				}
				return true
			}
			return create<Element[]>(listValidation)
		},
})

const boxType: Type<
	{ value: unknown },
	[ReturnType<typeof Argument.schema>],
	EmptyRules,
	<Value>(child: Schema<Value>) => AuthoredSchema<{ value: Value }, EmptyRules>
> = Type.composite({
	label: 'Box',
	arguments: [Argument.schema({ label: 'Value schema' })],
	validate: (value: { value: unknown }): ValidationResult =>
		value !== null && typeof value === 'object' && !Array.isArray(value) && Object.hasOwn(value, 'value')
			? true
			: 'Must be a box',
	factory:
		(create) =>
		<Value>(child: Schema<Value>) => {
			const validateBox = function (this: void, context: ValidationContext): ValidationResult {
				const result = Reflect.apply(child.validate, child, [(context.value as { value: unknown }).value])
				if (!result.valid) context.collectErrors(result.errors, 'value')
				return true
			}
			return create<{ value: Value }>(validateBox)
		},
})

const tupleType: Type<
	unknown[],
	[ReturnType<typeof Argument.list>],
	typeof minimumRules,
	<const Elements extends readonly Schema<unknown, unknown>[]>(
		elements: Elements,
	) => AuthoredSchema<{ -readonly [Index in keyof Elements]: Infer<Elements[Index]> }, typeof minimumRules>
> = Type.composite({
	label: 'Tuple',
	arguments: [Argument.list(Argument.schema(), { label: 'Element schemas' })],
	rules: { min: minimumLength },
	validate: (value: readonly unknown[]): ValidationResult => (Array.isArray(value) ? true : 'Must be an array'),
	factory:
		(create) =>
		<const Elements extends readonly Schema<unknown, unknown>[]>(elements: Elements) => {
			const validateTuple = function (this: void, context: ValidationContext): ValidationResult {
				const values = context.value as readonly unknown[]
				if (values.length !== elements.length)
					return `Must be a tuple of exactly ${elements.length} ${elements.length === 1 ? 'element' : 'elements'}`
				for (const [index, element] of elements.entries()) {
					const result = Reflect.apply(element.validate, element, [values[index]])
					if (!result.valid) context.collectErrors(result.errors, index)
				}
				return true
			}
			return create<{ -readonly [Index in keyof Elements]: Infer<Elements[Index]> }>(validateTuple)
		},
})

const objectType: Type<
	Record<string, unknown>,
	[ReturnType<typeof Argument.record>],
	EmptyRules,
	<const Fields extends Record<string, Schema<unknown, unknown>>>(
		fields: Fields,
	) => AuthoredSchema<{ -readonly [Key in keyof Fields]: Infer<Fields[Key]> }, EmptyRules>
> = Type.composite({
	label: 'Object',
	arguments: [Argument.record(Argument.schema(), { label: 'Field schemas' })],
	validate: (value: Record<string, unknown>): ValidationResult =>
		value !== null && typeof value === 'object' && !Array.isArray(value) ? true : 'Must be an object',
	factory:
		(create) =>
		<const Fields extends Record<string, Schema<unknown, unknown>>>(fields: Fields) => {
			const validateObject = function (this: void, context: ValidationContext): ValidationResult {
				const record = context.value as Record<string, unknown>
				for (const [key, child] of Object.entries(fields)) {
					const result = Reflect.apply(child.validate, child, [
						Object.hasOwn(record, key) ? record[key] : undefined,
					])
					if (!result.valid) context.collectErrors(result.errors, key)
				}
				return true
			}
			return create<{ -readonly [Key in keyof Fields]: Infer<Fields[Key]> }>(validateObject)
		},
})

export const commonTypes = {
	string: stringType,
	number: numberType,
	list: listType,
	box: boxType,
	tuple: tupleType,
	object: objectType,
}

export const commonLanguage = new Language(commonTypes)
export const s: {
	string: () => AuthoredSchema<string, typeof minimumRules>
	number: () => AuthoredSchema<number, Record<never, never>>
	list: <Value>(element: Schema<Value>) => AuthoredSchema<Value[], typeof minimumRules>
	box: <Value>(child: Schema<Value>) => AuthoredSchema<{ value: Value }, Record<never, never>>
	tuple: <const Elements extends readonly Schema<unknown, unknown>[]>(
		elements: Elements,
	) => AuthoredSchema<{ -readonly [Index in keyof Elements]: Infer<Elements[Index]> }, typeof minimumRules>
	object: <const Fields extends Record<string, Schema<unknown, unknown>>>(
		fields: Fields,
	) => AuthoredSchema<{ -readonly [Key in keyof Fields]: Infer<Fields[Key]> }, Record<never, never>>
} = commonLanguage.compile()
