import { PipeError, v } from 'valleyed'

export type ValidationResult = true | string
export type Metadata = { label?: string; description?: string }
export type ValidationPath = (string | number)[]
export type ValidationError = { path: ValidationPath; messages: string[] }
export type SchemaValidation<Value> = { valid: true; value: Value } | { valid: false; errors: ValidationError[] }
export type PortableValue =
	| null
	| boolean
	| number
	| string
	| (Metadata & {
			type: string
			arguments?: PortableValue[]
			rules?: AppliedRuleDescription[]
	  })
	| PortableValue[]
	| { [key: string]: PortableValue }
export type AppliedRuleDescription = { type: string; arguments?: PortableValue[] }
export type SchemaDescription = Metadata & {
	type: string
	arguments?: PortableValue[]
	rules?: AppliedRuleDescription[]
}
export type ArgumentDescription = Metadata &
	(
		| { type: 'string' | 'number' | 'boolean' | 'schema' }
		| { type: 'optional' | 'record' | 'list'; argument: ArgumentDescription }
	)

function isRecord(value: unknown): value is Record<string, unknown> {
	return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function check<Value>(value: unknown, predicate: (input: unknown) => boolean, message: string): Value {
	const result = v.compile(v.custom(predicate, message), { allErrors: true })(value)
	if (result instanceof PipeError) return raisePipeError(result)
	return result as Value
}

function raisePipeError(error: PipeError): never {
	throw error as unknown as Error
}

function hasOnlyKeys(value: Record<string, unknown>, allowed: readonly string[]): boolean {
	return Reflect.ownKeys(value).every((key) => typeof key === 'string' && allowed.includes(key))
}

function validMetadataFields(value: Record<string, unknown>): boolean {
	return (
		(!Object.hasOwn(value, 'label') || typeof value.label === 'string') &&
		(!Object.hasOwn(value, 'description') || typeof value.description === 'string')
	)
}

function checkMetadata(value: unknown): Metadata {
	return check<Metadata>(
		value,
		(input) => isRecord(input) && hasOnlyKeys(input, ['label', 'description']) && validMetadataFields(input),
		'Invalid metadata',
	)
}

export class Argument<Value> {
	declare readonly valueType: Value
	private constructor(readonly description: ArgumentDescription) {}

	static string(metadata: Metadata = {}): Argument<string> {
		return new Argument({ type: 'string', ...checkMetadata(metadata) })
	}

	static number(metadata: Metadata = {}): Argument<number> {
		return new Argument({ type: 'number', ...checkMetadata(metadata) })
	}

	static boolean(metadata: Metadata = {}): Argument<boolean> {
		return new Argument({ type: 'boolean', ...checkMetadata(metadata) })
	}

	static schema(metadata: Metadata = {}): Argument<Schema<unknown, unknown>> {
		return new Argument({ type: 'schema', ...checkMetadata(metadata) })
	}

	static optional<Value>(argument: Argument<Value>, metadata: Metadata = {}): Argument<Value | undefined> {
		return new Argument({ type: 'optional', argument: checkedDescriptor(argument), ...checkMetadata(metadata) })
	}

	static record<Value>(argument: Argument<Value>, metadata: Metadata = {}): Argument<Record<string, Value>> {
		return new Argument({ type: 'record', argument: checkedDescriptor(argument), ...checkMetadata(metadata) })
	}

	static list<Value>(
		argument: Argument<Value> & (undefined extends Value ? never : unknown),
		metadata: Metadata = {},
	): Argument<readonly Value[]> {
		const descriptor = checkedDescriptor(argument)
		check(
			descriptor,
			(input) => (input as ArgumentDescription).type !== 'optional',
			'List elements cannot be optional',
		)
		return new Argument({ type: 'list', argument: descriptor, ...checkMetadata(metadata) })
	}

	describe(): ArgumentDescription {
		return this.description
	}
}

export type Arguments = readonly Argument<unknown>[]
export type InferArgumentsFromTuple<Args extends Arguments> = Args extends readonly []
	? []
	: Args extends readonly [infer Head extends Argument<unknown>, ...infer Tail extends Arguments]
		? Head extends Argument<infer Value>
			? undefined extends Value
				? [Value?, ...InferArgumentsFromTuple<Tail>]
				: [Value, ...InferArgumentsFromTuple<Tail>]
			: never
		: Args[number] extends Argument<infer Value>
			? Value[]
			: never
export type InferArguments<Args extends Arguments> =
	InferArgumentsFromTuple<Args> extends infer Values extends readonly unknown[] ? [...Values] : never
export type RuleDescription = Metadata & { arguments?: ArgumentDescription[] }
export type RuleDefinition<Value, Args extends Arguments = []> = Metadata & {
	arguments?: Args
	validate: (value: Value, args: InferArguments<Args>) => ValidationResult
}

function validArgumentDescription(value: unknown): boolean {
	const actual = value instanceof Argument ? value.description : value
	if (
		!isRecord(actual) ||
		!hasOnlyKeys(actual, ['type', 'argument', 'label', 'description']) ||
		!validMetadataFields(actual)
	)
		return false
	if (typeof actual.type !== 'string') return false
	switch (actual.type) {
		case 'string':
		case 'number':
		case 'boolean':
		case 'schema':
			return !Object.hasOwn(actual, 'argument')
		case 'optional':
		case 'record':
			return Object.hasOwn(actual, 'argument') && validArgumentDescription(actual.argument)
		case 'list':
			return (
				Object.hasOwn(actual, 'argument') &&
				validArgumentDescription(actual.argument) &&
				(actual.argument as ArgumentDescription).type !== 'optional'
			)
		default:
			return false
	}
}

function checkedDescriptor(argument: unknown): ArgumentDescription {
	check(argument, (input) => input instanceof Argument, 'Invalid Argument descriptor')
	check(argument, validArgumentDescription, 'Invalid Argument descriptor')
	return (argument as Argument<unknown>).description
}

function validDescriptorList(value: unknown): value is readonly Argument<unknown>[] {
	return (
		Array.isArray(value) &&
		value.every((argument) => argument instanceof Argument && validArgumentDescription(argument))
	)
}

function normalizedArguments(supplied: readonly unknown[], descriptors: Arguments, label: string): unknown[] {
	check(supplied, Array.isArray, `${label} arguments must be a list`)
	check(descriptors, validDescriptorList, `Invalid ${label} descriptors`)
	check(
		supplied,
		(input) => (input as readonly unknown[]).length <= descriptors.length,
		`Too many ${label} arguments`,
	)
	const args = [...supplied]
	while (
		args.length > 0 &&
		args[args.length - 1] === undefined &&
		checkedDescriptor(descriptors[args.length - 1]).type === 'optional'
	)
		args.pop()
	for (let index = 0; index < descriptors.length; index += 1) {
		const descriptor = checkedDescriptor(descriptors[index])
		if (index >= args.length) {
			check(
				descriptor,
				(input) => (input as ArgumentDescription).type === 'optional',
				`Missing required ${label} argument`,
			)
		} else {
			args[index] = normalizeArgument(args[index], descriptor)
		}
	}
	return args
}

function validateConfiguration(value: unknown, descriptor: ArgumentDescription): boolean {
	if (!validArgumentDescription(descriptor)) return false
	switch (descriptor.type) {
		case 'optional':
			return value === undefined || validateConfiguration(value, descriptor.argument)
		case 'schema':
			return value instanceof Schema
		case 'string':
			return typeof value === 'string'
		case 'number':
			return typeof value === 'number' && Number.isFinite(value)
		case 'boolean':
			return typeof value === 'boolean'
		case 'list':
			return Array.isArray(value) && value.every((item) => validateConfiguration(item, descriptor.argument))
		case 'record':
			return (
				isRecord(value) &&
				Object.entries(value).every(
					([, item]) =>
						(descriptor.argument.type === 'optional' && item === undefined) ||
						validateConfiguration(item, descriptor.argument),
				)
			)
	}
}

function normalizeArgument(value: unknown, descriptor: ArgumentDescription): unknown {
	check(descriptor, validArgumentDescription, 'Invalid Argument descriptor')
	check(value, (input) => validateConfiguration(input, descriptor), 'Invalid configuration argument')
	return normalizeArgumentValue(value, descriptor)
}

function normalizeArgumentValue(value: unknown, descriptor: ArgumentDescription): unknown {
	switch (descriptor.type) {
		case 'optional':
			return value === undefined ? value : normalizeArgumentValue(value, descriptor.argument)
		case 'number':
			return Object.is(value, -0) ? 0 : value
		case 'list':
			return normalizeContainerValues(
				value,
				(value as readonly unknown[]).map((item, index) => [index, item] as const),
				(item) => normalizeArgumentValue(item, descriptor.argument),
			)
		case 'record':
			return normalizeContainerValues(
				value,
				Object.entries(value as Record<string, unknown>).filter(
					([, item]) => !(descriptor.argument.type === 'optional' && item === undefined),
				),
				(item) => normalizeArgumentValue(item, descriptor.argument),
			)
		case 'string':
		case 'boolean':
		case 'schema':
			return value
	}
}

function normalizeContainerValues(
	original: unknown,
	entries: readonly (readonly [string | number, unknown])[],
	normalize: (value: unknown) => unknown,
): unknown {
	let changed =
		entries.length !== (Array.isArray(original) ? original.length : Object.keys(original as object).length)
	const normalized = entries.map(([key, value]) => {
		const next = normalize(value)
		if (!Object.is(next, value)) changed = true
		return [key, next] as const
	})
	if (!changed) return original
	return Array.isArray(original)
		? normalized.map(([, value]) => value)
		: Object.fromEntries(normalized as readonly (readonly [string, unknown])[])
}

export class Rule<Value, const Args extends Arguments = []> {
	readonly arguments: Args
	readonly validate: RuleDefinition<Value, Args>['validate']
	readonly label: string | undefined
	readonly description: string | undefined

	constructor(definition: RuleDefinition<Value, Args>) {
		check(definition, validRuleDefinition, 'Invalid Rule definition or argument ordering')
		this.arguments = (definition.arguments === undefined ? [] : definition.arguments) as unknown as Args
		this.validate = definition.validate
		this.label = definition.label
		this.description = definition.description
	}

	describe(): RuleDescription {
		const arguments_ = this.arguments.map((argument) => checkedDescriptor(argument))
		return {
			...(this.label === undefined ? {} : { label: this.label }),
			...(this.description === undefined ? {} : { description: this.description }),
			...(arguments_.length === 0 ? {} : { arguments: arguments_ }),
		}
	}
}

function validRuleDefinition(value: unknown): boolean {
	if (!isRecord(value) || typeof value.validate !== 'function' || !validMetadataFields(value)) return false
	const args = value.arguments === undefined ? [] : value.arguments
	if (!validDescriptorList(args)) return false
	let optional = false
	for (const argument of args) {
		const descriptor = checkedDescriptor(argument)
		if (descriptor.type === 'optional') optional = true
		else if (optional) return false
	}
	return true
}

export type CompatibleRules<Value, Rules> = {
	[Key in keyof Rules]: Rules[Key] extends Rule<infer Accepted, infer Args>
		? [Value] extends [Accepted]
			? Rule<Accepted, Args>
			: never
		: never
}
export type GeneratedRuleMethods<Value, Rules> = {
	[Key in keyof Rules]: Rules[Key] extends Rule<infer _Accepted, infer Args>
		? (...args: InferArguments<Args>) => AuthoredSchema<Value, Rules>
		: never
}
export type AuthoredSchema<Value, Rules> = Schema<Value, Rules> & GeneratedRuleMethods<Value, Rules>
export type SchemaCreator<Rules> = <Value>(check: SchemaCheck) => AuthoredSchema<Value, Rules>
export type ExpandValue<Value, Seen = never> = Value extends
	string | number | bigint | boolean | symbol | null | undefined
	? Value
	: Value extends (...args: never[]) => unknown
		? Value
		: Value extends abstract new (...args: never[]) => unknown
			? Value
			: Value extends
						Date | RegExp | Error | ReadonlyMap<unknown, unknown> | ReadonlySet<unknown> | Promise<unknown>
				? Value
				: [Value] extends [Seen]
					? Value
					: Value extends object
						? { [Key in keyof Value]: ExpandValue<Value[Key], Seen | Value> } extends infer Expanded
							? Expanded extends Value
								? Expanded
								: Value
							: never
						: Value
export type Infer<Instance> = Instance extends Schema<infer Value, unknown> ? ExpandValue<Value> : never
export type ValidationContext = {
	readonly value: unknown
	collectErrors(errors: readonly ValidationError[], segment?: string | number): void
}
export type SchemaCheck = (context: ValidationContext) => ValidationResult

type RuntimeRule = {
	arguments: Arguments
	validate: (...args: never[]) => ValidationResult
	describe(): RuleDescription
}
type RuntimeRules = Readonly<Record<string, RuntimeRule>>
type RuleApplication = { type: string; arguments: readonly unknown[] }
type SchemaBinding = { type: string; arguments: readonly unknown[]; descriptors: Arguments }
type SchemaState = {
	check: SchemaCheck
	rules: RuntimeRules
	binding?: SchemaBinding
	applications: readonly RuleApplication[]
	metadata: Metadata
	typeValidate?: (value: unknown) => ValidationResult
}
const schemaStates = new WeakMap<object, SchemaState>()

class ErrorCollector {
	readonly errors: ValidationError[] = []
	readonly byPath = new Map<string, ValidationError>()

	add(path: ValidationPath, message: string): void {
		this.addMessages(path, [message])
	}

	addMessages(path: ValidationPath, messages: readonly string[]): void {
		const key = JSON.stringify(path)
		let error = this.byPath.get(key)
		if (error === undefined) {
			error = { path: [...path], messages: [] }
			this.byPath.set(key, error)
			this.errors.push(error)
		}
		error.messages.push(...messages)
	}

	collect(errors: readonly ValidationError[], path: ValidationPath, segment?: string | number): void {
		const prefix = segment === undefined ? path : [...path, segment]
		for (const error of errors) this.addMessages([...prefix, ...error.path], error.messages)
	}
}

function schemaState(schema: object): SchemaState {
	return check<SchemaState>(schemaStates.get(schema), (input) => input !== undefined, 'Invalid Schema state')
}

function checkedResult(result: unknown): ValidationResult {
	if (result === true || typeof result === 'string') return result
	return check(
		result,
		(input) => input === true || typeof input === 'string',
		'Validator must return true or a string',
	)
}

function defineRuleMethods(schema: Schema<unknown, unknown>, rules: RuntimeRules): void {
	for (const name of Object.keys(rules)) {
		Object.defineProperty(schema, name, {
			value: (...args: unknown[]) => applyRule(schema, name, args),
			writable: true,
			enumerable: true,
			configurable: true,
		})
	}
}

function createSchema<Value, Rules>(check_: SchemaCheck, rules: RuntimeRules): AuthoredSchema<Value, Rules> {
	const schema = new Schema<Value, Rules>(check_)
	schemaStates.set(schema, { check: check_, rules, applications: [], metadata: {} })
	defineRuleMethods(schema, rules)
	return schema as AuthoredSchema<Value, Rules>
}

function copySchema<Value, Rules>(source: Schema<Value, Rules>, state: SchemaState): AuthoredSchema<Value, Rules> {
	check(source, (input) => input instanceof Schema && schemaStates.has(input), 'Invalid Schema state')
	const schema = new Schema<Value, Rules>(state.check)
	schemaStates.set(schema, state)
	defineRuleMethods(schema, state.rules)
	return schema as AuthoredSchema<Value, Rules>
}

function applyRule<Value, Rules>(
	schema: Schema<Value, Rules>,
	name: string,
	supplied: readonly unknown[],
): AuthoredSchema<Value, Rules> {
	const state = schemaState(schema)
	const rule = check<RuntimeRule>(state.rules[name], (input) => input !== undefined, `Unknown Rule: ${name}`)
	const args = normalizedArguments(supplied, rule.arguments, 'Rule')
	return copySchema(schema, { ...state, applications: [...state.applications, { type: name, arguments: args }] })
}

function bindSchema<Value, Rules>(
	source: Schema<Value, Rules>,
	rules: RuntimeRules,
	binding: SchemaBinding,
	typeValidate: (value: unknown) => ValidationResult,
): AuthoredSchema<Value, Rules> {
	return copySchema(source, { ...schemaState(source), rules, binding, typeValidate })
}

export class Schema<Value, Rules = Record<never, never>> {
	declare readonly valueType: Value

	constructor(check_: SchemaCheck) {
		check(check_, (input) => typeof input === 'function', 'Schema check must be a function')
		schemaStates.set(this, { check: check_, rules: {}, applications: [], metadata: {} })
	}

	validate: (value: unknown) => SchemaValidation<Value> = (value) => {
		const collector = new ErrorCollector()
		this.#collect(value, [], collector)
		return collector.errors.length === 0
			? { valid: true, value: value as Value }
			: { valid: false, errors: collector.errors }
	}

	#collect(value: unknown, path: ValidationPath, collector: ErrorCollector): void {
		const state = schemaState(this)
		if (state.typeValidate !== undefined) {
			const typeResult = checkedResult(state.typeValidate(value))
			if (typeResult !== true) {
				collector.add(path, typeResult)
				return
			}
		}
		const result = checkedResult(
			state.check({ value, collectErrors: (errors, segment) => collector.collect(errors, path, segment) }),
		)
		if (result !== true) {
			collector.add(path, result)
			return
		}
		for (const application of state.applications) {
			const rule = check<RuntimeRule>(
				state.rules[application.type],
				(input) => input !== undefined,
				`Unknown Rule: ${application.type}`,
			)
			const ruleResult = checkedResult(Reflect.apply(rule.validate, undefined, [value, application.arguments]))
			if (ruleResult !== true) collector.add(path, ruleResult)
		}
	}

	metadata(metadata: Metadata): AuthoredSchema<Value, Rules> {
		const fields = checkMetadata(metadata)
		const state = schemaState(this)
		return copySchema(this, {
			...state,
			metadata: {
				...state.metadata,
				...(Object.hasOwn(fields, 'label') ? { label: fields.label } : {}),
				...(Object.hasOwn(fields, 'description') ? { description: fields.description } : {}),
			},
		})
	}

	describe(): SchemaDescription {
		const state = schemaState(this)
		const binding = check<SchemaBinding>(
			state.binding,
			(input) => input !== undefined,
			'Schema has no registered Type identity',
		)
		const arguments_ = encodeArguments(binding.arguments, binding.descriptors)
		const rules = state.applications.map((application) => {
			const rule = check<RuntimeRule>(
				state.rules[application.type],
				(input) => input !== undefined,
				`Unknown Rule: ${application.type}`,
			)
			const encoded = encodeArguments(application.arguments, rule.arguments)
			return { type: application.type, ...(encoded.length === 0 ? {} : { arguments: encoded }) }
		})
		return {
			type: binding.type,
			...(arguments_.length === 0 ? {} : { arguments: arguments_ }),
			...(rules.length === 0 ? {} : { rules }),
			...state.metadata,
		}
	}
}

function encodeArgument(value: unknown, descriptor: ArgumentDescription): PortableValue {
	check(descriptor, validArgumentDescription, 'Invalid Argument descriptor')
	switch (descriptor.type) {
		case 'optional':
			check(value, (input) => input !== undefined, 'Undefined cannot be serialized inside an argument')
			return encodeArgument(value, descriptor.argument)
		case 'schema':
			return (value as Schema<unknown, unknown>).describe()
		case 'string':
		case 'boolean':
			return value as string | boolean
		case 'number':
			return Object.is(value, -0) ? 0 : (value as number)
		case 'list':
			return Array.from(value as readonly unknown[], (item) => encodeArgument(item, descriptor.argument))
		case 'record':
			return Object.fromEntries(
				Object.entries(value as Record<string, unknown>)
					.filter(([, item]) => !(descriptor.argument.type === 'optional' && item === undefined))
					.map(([key, item]) => [key, encodeArgument(item, descriptor.argument)]),
			)
	}
}

function encodeArguments(values: readonly unknown[], descriptors: Arguments): PortableValue[] {
	return Array.from(values, (value, index) => encodeArgument(value, checkedDescriptor(descriptors[index])))
}

function validateArgumentValueForRestore(
	value: unknown,
	descriptor: ArgumentDescription,
	visitSchema: (value: unknown) => void,
): void {
	check(descriptor, validArgumentDescription, 'Invalid Argument descriptor')
	switch (descriptor.type) {
		case 'optional':
			if (value !== undefined) validateArgumentValueForRestore(value, descriptor.argument, visitSchema)
			return
		case 'schema':
			visitSchema(value)
			return
		case 'list':
			check(value, Array.isArray, 'Argument must be a list')
			for (const item of value as readonly unknown[])
				validateArgumentValueForRestore(item, descriptor.argument, visitSchema)
			return
		case 'record':
			check(value, isRecord, 'Argument must be a record')
			for (const item of Object.values(value as Record<string, unknown>)) {
				if (descriptor.argument.type === 'optional' && item === undefined) continue
				validateArgumentValueForRestore(item, descriptor.argument, visitSchema)
			}
			return
		default:
			normalizeArgument(value, descriptor)
	}
}

function validatePositionalArguments(
	supplied: unknown,
	descriptors: Arguments,
	label: string,
	visit: (value: unknown, descriptor: ArgumentDescription) => void,
): void {
	check(supplied, Array.isArray, `${label} arguments must be a list`)
	const args = supplied as readonly unknown[]
	check(args, (input) => Array.isArray(input) && input.length <= descriptors.length, `Too many ${label} arguments`)
	check(descriptors, validDescriptorList, `Invalid ${label} descriptors`)
	let length = args.length
	while (
		length > 0 &&
		args[length - 1] === undefined &&
		checkedDescriptor(descriptors[length - 1]).type === 'optional'
	)
		length -= 1
	for (let index = 0; index < descriptors.length; index += 1) {
		const descriptor = checkedDescriptor(descriptors[index])
		if (index < length) visit(args[index], descriptor)
		else
			check(
				descriptor,
				(input) => (input as ArgumentDescription).type === 'optional',
				`Missing required ${label} argument`,
			)
	}
}

export type SchemaFactory = (...args: never[]) => unknown
type RegisteredType = {
	arguments: Arguments
	rules: unknown
	compile(name: string): SchemaFactory
	describe(): RuleDescription & { rules?: Record<string, RuleDescription> }
}
function validRuntimeRules(value: unknown): boolean {
	if (!isRecord(value)) return false
	const schemaMembers = new Schema(() => true)
	return Object.keys(value).every((name) => !(name in schemaMembers) && value[name] instanceof Rule)
}

export class Type<Value, const Args extends Arguments, const Rules, Factory extends SchemaFactory> extends Rule<
	Value,
	Args
> {
	readonly rules: Rules
	readonly #rawFactory: Factory
	readonly #runtimeRules: RuntimeRules

	private constructor(
		definition: RuleDefinition<Value, Args> & { rules?: Rules & CompatibleRules<NoInfer<Value>, Rules> },
		builder: (create: SchemaCreator<Rules>) => Factory,
	) {
		super(definition)
		const rules = definition.rules === undefined ? {} : definition.rules
		check(rules, validRuntimeRules, 'Invalid Type Rules or Schema member collision')
		this.rules = rules as Rules
		this.#runtimeRules = this.rules as unknown as RuntimeRules
		const create: SchemaCreator<Rules> = <Output>(check_: SchemaCheck) =>
			createSchema<Output, Rules>(check_, this.#runtimeRules)
		const produced = builder(create)
		check(produced, (input) => typeof input === 'function', 'Composite factory must be a function')
		this.#rawFactory = produced
	}

	compile(name: string): Factory {
		check(name, (input) => typeof input === 'string', 'Type identity must be a string')
		return new Proxy(this.#rawFactory, {
			apply: (target, receiver, supplied: unknown[]) => {
				const args = normalizedArguments(supplied, this.arguments, 'Type')
				const source = Reflect.apply(target, receiver, args) as Schema<unknown, unknown>
				check(source, (input) => input instanceof Schema, 'Type factory must return a Schema')
				return bindSchema(
					source,
					this.#runtimeRules,
					{ type: name, arguments: args, descriptors: this.arguments },
					(value) => this.validate(value as Value, args as InferArguments<Args>),
				)
			},
		})
	}

	override describe(): RuleDescription & { rules?: Record<string, RuleDescription> } {
		const rules = Object.fromEntries(
			Object.entries(this.#runtimeRules).map(([key, rule]) => [key, rule.describe()]),
		)
		return { ...super.describe(), ...(Object.keys(rules).length === 0 ? {} : { rules }) }
	}

	static primitive<Value, const Args extends Arguments = [], const Rules = Record<never, never>>(
		definition: RuleDefinition<Value, Args> & { rules?: Rules & CompatibleRules<NoInfer<Value>, Rules> },
	): Type<Value, Args, Rules, (...args: InferArguments<Args>) => AuthoredSchema<Value, Rules>> {
		return new Type(
			definition,
			(create) =>
				(..._args: InferArguments<Args>) =>
					create<Value>(() => true),
		)
	}

	static composite<
		Value,
		const Args extends Arguments = [],
		const Rules = Record<never, never>,
		Factory extends (...args: InferArguments<Args>) => Schema<NoInfer<Value>, unknown> = (
			...args: InferArguments<Args>
		) => Schema<NoInfer<Value>, unknown>,
	>(
		definition: RuleDefinition<Value, Args> & { rules?: Rules & CompatibleRules<NoInfer<Value>, Rules> } & {
			factory: (
				create: SchemaCreator<NoInfer<Rules>>,
			) => Factory &
				((...args: InferArguments<Args>) => AuthoredSchema<NoInfer<Value>, NoInfer<Rules>>) &
				(ReturnType<Factory> extends Promise<unknown> ? never : unknown)
		},
	): Type<Value, Args, Rules, Factory> {
		check(definition.factory, (input) => typeof input === 'function', 'Composite Type requires a factory')
		return new Type(definition, definition.factory)
	}
}

export class Language<
	const Types extends Record<
		string,
		{
			arguments: Arguments
			rules: unknown
			compile(name: string): SchemaFactory
			describe(): RuleDescription & { rules?: Record<string, RuleDescription> }
		}
	>,
> {
	constructor(readonly types: Types) {
		check(
			types,
			(input) => isRecord(input) && Object.values(input).every((type) => type instanceof Type),
			'Invalid Language Type map',
		)
	}

	compile(): { [Key in keyof Types]: ReturnType<Types[Key]['compile']> } {
		return Object.fromEntries(Object.entries(this.types).map(([name, type]) => [name, type.compile(name)])) as {
			[Key in keyof Types]: ReturnType<Types[Key]['compile']>
		}
	}

	describe(): { types: Record<string, RuleDescription & { rules?: Record<string, RuleDescription> }> } {
		return { types: Object.fromEntries(Object.entries(this.types).map(([name, type]) => [name, type.describe()])) }
	}

	#preflightNode(description: unknown): void {
		const node = check<Record<string, unknown>>(
			description,
			(input) =>
				isRecord(input) &&
				hasOnlyKeys(input, ['type', 'arguments', 'rules', 'label', 'description']) &&
				Object.hasOwn(input, 'type') &&
				typeof input.type === 'string' &&
				validMetadataFields(input),
			'Invalid Schema description',
		)
		const name = node.type as string
		check(name, (input) => typeof input === 'string' && Object.hasOwn(this.types, input), 'Unknown Type')
		const definition = check<RegisteredType>(
			this.types[name as keyof Types],
			(input) => input !== undefined,
			'Unknown Type',
		)
		const arguments_ = Object.hasOwn(node, 'arguments') ? node.arguments : []
		validatePositionalArguments(arguments_, definition.arguments, 'Type', (value, descriptor) =>
			validateArgumentValueForRestore(value, descriptor, (nested) => this.#preflightNode(nested)),
		)
		const rules = definition.rules as RuntimeRules
		const applications = Object.hasOwn(node, 'rules') ? node.rules : []
		check(applications, Array.isArray, 'Schema Rules must be a list')
		for (const application of applications as readonly unknown[]) {
			const ruleNode = check<Record<string, unknown>>(
				application,
				(input) =>
					isRecord(input) &&
					hasOnlyKeys(input, ['type', 'arguments']) &&
					Object.hasOwn(input, 'type') &&
					typeof input.type === 'string',
				'Invalid applied Rule description',
			)
			const ruleName = ruleNode.type as string
			check(ruleName, (input) => typeof input === 'string' && Object.hasOwn(rules, input), 'Unknown Rule')
			const rule = check<RuntimeRule>(rules[ruleName], (input) => input !== undefined, 'Unknown Rule')
			const ruleArguments = Object.hasOwn(ruleNode, 'arguments') ? ruleNode.arguments : []
			validatePositionalArguments(ruleArguments, rule.arguments, 'Rule', (value, descriptor) =>
				validateArgumentValueForRestore(value, descriptor, (nested) => this.#preflightNode(nested)),
			)
		}
	}

	restore(description: unknown): Schema<unknown> {
		this.#preflightNode(description)
		const node = description as Record<string, unknown>
		const name = node.type as keyof Types & string
		const definition = check<RegisteredType>(this.types[name], (input) => input !== undefined, 'Unknown Type')
		const supplied = (Object.hasOwn(node, 'arguments') ? node.arguments : []) as readonly unknown[]
		const decoded = supplied.map((value, index) =>
			this.#decodeArgument(value, checkedDescriptor(definition.arguments[index])),
		)
		let schema = Reflect.apply(definition.compile(name), undefined, decoded) as AuthoredSchema<unknown, unknown>
		const rules = definition.rules as RuntimeRules
		const applications = (Object.hasOwn(node, 'rules') ? node.rules : []) as readonly Record<string, unknown>[]
		for (const application of applications) {
			const rule = check<RuntimeRule>(
				rules[application.type as string],
				(input) => input !== undefined,
				'Unknown Rule',
			)
			const suppliedArguments = (
				Object.hasOwn(application, 'arguments') ? application.arguments : []
			) as readonly unknown[]
			const ruleArguments: Arguments = rule.arguments === undefined ? [] : rule.arguments
			const args = suppliedArguments.map((value, index) =>
				this.#decodeArgument(value, checkedDescriptor(ruleArguments[index])),
			)
			schema = applyRule(schema, application.type as string, args)
		}
		const metadata: Metadata = {
			...(Object.hasOwn(node, 'label') ? { label: node.label as string } : {}),
			...(Object.hasOwn(node, 'description') ? { description: node.description as string } : {}),
		}
		return Object.keys(metadata).length === 0 ? schema : schema.metadata(metadata)
	}

	#decodeArgument(value: unknown, descriptor: ArgumentDescription): unknown {
		check(descriptor, validArgumentDescription, 'Invalid Argument descriptor')
		switch (descriptor.type) {
			case 'optional':
				return value === undefined ? undefined : this.#decodeArgument(value, descriptor.argument)
			case 'schema':
				return this.restore(value)
			case 'list':
				return (value as readonly unknown[]).map((item) => this.#decodeArgument(item, descriptor.argument))
			case 'record':
				return Object.fromEntries(
					Object.entries(value as Record<string, unknown>)
						.filter(([, item]) => !(descriptor.argument.type === 'optional' && item === undefined))
						.map(([key, item]) => [key, this.#decodeArgument(item, descriptor.argument)]),
				)
			default:
				return normalizeArgument(value, descriptor)
		}
	}
}
