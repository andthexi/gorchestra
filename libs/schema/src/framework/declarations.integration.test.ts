import { createHash } from 'node:crypto'
import {
	existsSync,
	mkdtempSync,
	mkdirSync,
	readFileSync,
	readdirSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

import ts from 'typescript'
import { expect, it, expectTypeOf } from 'vitest'

import { Argument, Language, Rule, Schema, Type, type Infer } from './index.js'

type TupleValue<Elements extends readonly Schema<unknown, unknown>[]> = {
	-readonly [Index in keyof Elements]: Infer<Elements[Index]>
}

type IsAny<Value> = 0 extends 1 & Value ? true : false
type IsAnySchema<Value> = Infer<Schema<Value>> extends infer Inferred ? IsAny<Inferred> : never

const minimum = new Rule({
	arguments: [Argument.number(), Argument.optional(Argument.string())],
	validate: (value: string | readonly unknown[], [length, message]) =>
		value.length >= length ? true : (message ?? 'Below minimum'),
})

const textType = Type.primitive({
	rules: { min: minimum },
	validate: (value: string) => (typeof value === 'string' ? true : 'Expected text'),
})

const numberType = Type.primitive({
	validate: (value: number) => (typeof value === 'number' ? true : 'Expected number'),
})

const booleanType = Type.primitive({
	validate: (value: boolean) => (typeof value === 'boolean' ? true : 'Expected boolean'),
})

const compatibleBase = Type.primitive({ validate: (_value: number | string) => true })
const compatibleOutput = Type.composite({
	validate: (_value: number) => true,
	factory: (create) => () => create<number>(() => true),
})
const boxType = Type.composite({
	arguments: [Argument.schema()],
	validate: (_value: { value: unknown }) => true,
	factory:
		(create) =>
		<Value>(child: Schema<Value>) =>
			create<{ value: Value }>((context) => {
				const result = child.validate((context.value as { value: unknown }).value)
				if (!result.valid) context.collectErrors(result.errors, 'value')
				return true
			}),
})

const tupleType = Type.composite({
	arguments: [Argument.list(Argument.schema())],
	rules: { min: minimum },
	validate: (value: readonly unknown[]) => (Array.isArray(value) ? true : 'Expected a tuple'),
	factory:
		(create) =>
		<const Elements extends readonly Schema<unknown, unknown>[]>(elements: Elements) =>
			create<TupleValue<Elements>>((context) => {
				const value = context.value as readonly unknown[]
				if (value.length !== elements.length) return `Expected exactly ${elements.length} items`
				for (const [index, child] of elements.entries()) {
					const result = child.validate(value[index])
					if (!result.valid) context.collectErrors(result.errors, index)
				}
				return true
			}),
})

const configurationObservations: Array<[string, number | undefined]> = []
const configuredType = Type.composite({
	arguments: [Argument.string(), Argument.optional(Argument.number())],
	validate: (_value: string) => true,
	factory: (create) => (label: string, count?: number) => {
		configurationObservations.push([label, count])
		return create<string>(() => true)
	},
})
const noRuleComposite = Type.composite({
	validate: (_value: number) => true,
	factory: (create) => () => create<number>(() => true),
})
const language = new Language({
	text: textType,
	number: numberType,
	boolean: booleanType,
	box: boxType,
	tuple: tupleType,
	configured: configuredType,
	noRuleComposite,
	compatibleBase,
	compatibleOutput,
})
const types = language.compile()

const repeatedTupleUnit = [
	types.text(),
	types.number(),
	types.box(types.text()),
	types.tuple([types.boolean(), types.text()] as const),
] as const
const tuple37Elements = [
	...repeatedTupleUnit,
	...repeatedTupleUnit,
	...repeatedTupleUnit,
	...repeatedTupleUnit,
	...repeatedTupleUnit,
	...repeatedTupleUnit,
	...repeatedTupleUnit,
	...repeatedTupleUnit,
	...repeatedTupleUnit,
	types.text(),
] as const

type Tuple37Unit = [string, number, { value: string }, [boolean, string]]
type ExpectedTuple37 = [
	...Tuple37Unit,
	...Tuple37Unit,
	...Tuple37Unit,
	...Tuple37Unit,
	...Tuple37Unit,
	...Tuple37Unit,
	...Tuple37Unit,
	...Tuple37Unit,
	...Tuple37Unit,
	string,
]
const tuple37 = types.tuple(tuple37Elements).metadata({ label: 'Thirty-seven positions' }).min(1)

const widenedChildren: Schema<string>[] = [types.text(), types.text()]
const widenedTuple = types.tuple(widenedChildren)

const chainedText = types.text().min(2, 'Too short').metadata({ label: 'Name', description: '' }).min(3)
const configuredSchema = types.configured('items', 4)
const boxedTuple = types.box(types.tuple([types.text(), types.number()] as const))
const compiledText = textType.compile('compiledText')
const compiledTextSchema = compiledText().min(2)

it('preserves generic factories, generated Rule methods, configuration arguments, metadata and tuple inference', () => {
	expectTypeOf<Parameters<typeof minimum.validate>[1]>().toEqualTypeOf<[number, (string | undefined)?]>()
	expectTypeOf<Parameters<typeof types.configured>>().toEqualTypeOf<[string, (number | undefined)?]>()
	expectTypeOf<Infer<typeof configuredSchema>>().toEqualTypeOf<string>()
	expectTypeOf<Parameters<typeof compiledText>>().toEqualTypeOf<[]>()
	expectTypeOf<Infer<typeof compiledTextSchema>>().toEqualTypeOf<string>()
	expectTypeOf<Parameters<typeof chainedText.min>>().toEqualTypeOf<[number, (string | undefined)?]>()
	expectTypeOf<Infer<typeof chainedText>>().toEqualTypeOf<string>()
	expectTypeOf<Infer<typeof boxedTuple>>().toEqualTypeOf<{ value: [string, number] }>()
	expectTypeOf<Infer<typeof widenedTuple>>().toEqualTypeOf<string[]>()
	expectTypeOf<Infer<typeof tuple37>>().toEqualTypeOf<ExpectedTuple37>()
	expectTypeOf<Infer<typeof tuple37>['length']>().toEqualTypeOf<37>()
	expectTypeOf<Infer<typeof tuple37>[36]>().toEqualTypeOf<string>()
	expect(widenedTuple).toBeInstanceOf(Schema)
	expect(boxedTuple).toBeInstanceOf(Schema)
	expect(compiledTextSchema.describe()).toEqual({ type: 'compiledText', rules: [{ type: 'min', arguments: [2] }] })

	expect(configurationObservations).toEqual([['items', 4]])
	expect(configuredSchema.describe()).toEqual({ type: 'configured', arguments: ['items', 4] })
	expect(chainedText.describe()).toEqual({
		type: 'text',
		rules: [
			{ type: 'min', arguments: [2, 'Too short'] },
			{ type: 'min', arguments: [3] },
		],
		label: 'Name',
		description: '',
	})
	expect(
		tuple37.validate(
			Array.from({ length: 37 }, (_, index) => {
				switch (index % 4) {
					case 0:
						return 'text'
					case 1:
						return 1
					case 2:
						return { value: 'text' }
					default:
						return [true, 'text']
				}
			}),
		),
	).toMatchObject({ valid: true })
})

type Person = { name: string; age: number }
type Recursive = { readonly person: Person; readonly next?: Recursive }
type BrandedString = string & { readonly __brand: unique symbol }

class NominalPerson {
	private readonly identity = 'nominal'
	readonly person: Person = { name: 'Ada', age: 37 }
}

type Builtins = {
	date: Date
	pattern: RegExp
	failure: Error
	map: Map<string, Person>
	set: Set<Person>
	promise: Promise<Person>
}

it('preserves deep Infer modifiers, brands, nominal and callable identities, builtins, recursion, tuples and unions', () => {
	type DeepValue = {
		readonly optional?: Person
		readonly tuple: readonly [Person, number?, ...Person[]]
		readonly list: readonly Person[]
		readonly union: { kind: 'person'; person: Person } | { kind: 'empty' }
	}
	type ExpectedDeep = {
		readonly optional?: { name: string; age: number }
		readonly tuple: readonly [{ name: string; age: number }, number?, ...{ name: string; age: number }[]]
		readonly list: readonly { name: string; age: number }[]
		readonly union: { kind: 'person'; person: { name: string; age: number } } | { kind: 'empty' }
	}

	expectTypeOf<Infer<Schema<DeepValue>>>().toEqualTypeOf<ExpectedDeep>()
	expectTypeOf<Infer<Schema<BrandedString>>>().toEqualTypeOf<BrandedString>()
	expectTypeOf<Infer<Schema<NominalPerson>>>().toEqualTypeOf<NominalPerson>()
	expectTypeOf<Infer<Schema<(person: Person) => Date>>>().toEqualTypeOf<(person: Person) => Date>()
	expectTypeOf<Infer<Schema<Builtins>>>().toEqualTypeOf<Builtins>()
	expectTypeOf<Infer<Schema<Recursive>>>().toEqualTypeOf<Recursive>()
	expectTypeOf<Infer<Schema<unknown>>>().toEqualTypeOf<unknown>()
	expectTypeOf<Infer<Schema<never>>>().toEqualTypeOf<never>()
	expectTypeOf<IsAnySchema<never>>().toEqualTypeOf<false>()
})

function readCompilerOptions(configPath: string): ts.CompilerOptions {
	const configContents = ts.sys.readFile(configPath)
	if (configContents === undefined)
		throw new Error(`Unable to read TypeScript config: ${relative(process.cwd(), configPath)}`)
	const config = ts.parseConfigFileTextToJson(configPath, configContents)
	if (config.error !== undefined) {
		throw new Error(ts.flattenDiagnosticMessageText(config.error.messageText, '\n'))
	}
	return ts.parseJsonConfigFileContent(config.config, ts.sys, dirname(configPath), undefined, configPath).options
}

function listFiles(directory: string): string[] {
	return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
		const path = resolve(directory, entry.name)
		return entry.isDirectory() ? listFiles(path) : [path]
	})
}

function sha256(content: string): string {
	return createHash('sha256').update(content).digest('hex')
}

function diagnostics(program: ts.Program): string[] {
	return ts
		.getPreEmitDiagnostics(program)
		.map((diagnostic) => ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'))
}

function moduleResolution(specifier: string, containingFile: string, options: ts.CompilerOptions): string | undefined {
	const resolved = ts.resolveModuleName(specifier, containingFile, options, ts.sys).resolvedModule?.resolvedFileName
	return resolved
}

function consumerSource(packageName: string): string {
	const expressionFor = (index: number): string => {
		switch (index % 4) {
			case 0:
				return 'types.text()'
			case 1:
				return 'types.number()'
			case 2:
				return 'types.box(types.text())'
			default:
				return 'types.tuple([types.boolean(), types.text()] as const)'
		}
	}
	const expectedFor = (index: number): string => {
		switch (index % 4) {
			case 0:
				return 'string'
			case 1:
				return 'number'
			case 2:
				return '{ value: string }'
			default:
				return '[boolean, string]'
		}
	}
	const expressions = Array.from({ length: 37 }, (_, index) => expressionFor(index)).join(',\n\t')
	const expected = Array.from({ length: 37 }, (_, index) => expectedFor(index)).join(',\n\t')

	return `import { Argument, Language, Rule, Schema, Type, type ExpandValue, type Infer, type SchemaValidation } from '${packageName}'

type Equal<Left, Right> = (<Value>() => Value extends Left ? 1 : 2) extends <Value>() => Value extends Right ? 1 : 2 ? true : false
type Expect<Value extends true> = Value
type ExpandedValue = ExpandValue<{ readonly nested: { label: string } }>
type ExpandedValueCheck = Expect<Equal<ExpandedValue, { readonly nested: { label: string } }>>
type TupleValue<Elements extends readonly Schema<unknown, unknown>[]> = {
	-readonly [Index in keyof Elements]: Infer<Elements[Index]>
}

const minimum = new Rule({
	arguments: [Argument.number(), Argument.optional(Argument.string())],
	validate: (value: string | readonly unknown[], [length, message]) => value.length >= length ? true : (message ?? 'Below minimum'),
})
const textType = Type.primitive({ rules: { min: minimum }, validate: (value: string) => typeof value === 'string' ? true : 'Expected text' })
const numberType = Type.primitive({ validate: (value: number) => typeof value === 'number' ? true : 'Expected number' })
const booleanType = Type.primitive({ validate: (value: boolean) => typeof value === 'boolean' ? true : 'Expected boolean' })
const boxType = Type.composite({
	arguments: [Argument.schema()],
	validate: (_value: { value: unknown }) => true,
	factory: (create) => <Value>(child: Schema<Value>) => create<{ value: Value }>(() => true),
})
const tupleType = Type.composite({
	arguments: [Argument.list(Argument.schema())],
	rules: { min: minimum },
	validate: (value: readonly unknown[]) => Array.isArray(value) ? true : 'Expected tuple',
	factory: create => <const Elements extends readonly Schema<unknown, unknown>[]>(elements: Elements) => create<TupleValue<Elements>>(() => true),
})
const configuredType = Type.composite({
	arguments: [Argument.string(), Argument.optional(Argument.number())],
	validate: (_value: string) => true,
	factory: create => (label: string, count?: number) => create<string>(() => true),
})
const types = new Language({ text: textType, number: numberType, boolean: booleanType, box: boxType, tuple: tupleType, configured: configuredType }).compile()
const tuple37 = types.tuple([
	${expressions}
] as const).metadata({ label: 'Thirty-seven positions' }).min(1)
const chained = types.text().min(2, 'Too short').metadata({ label: 'Name', description: '' }).min(3)
const configured = types.configured('items', 4)
type Person = { name: string; age: number }
type DeepInput = {
	readonly optional?: Person
	readonly tuple: readonly [Person, number?, ...Person[]]
	readonly list: readonly Person[]
	readonly union: { kind: 'person'; person: Person } | { kind: 'empty' }
}
type DeepDisplay = Infer<Schema<DeepInput>>
type ExpectedDeep = {
	readonly optional?: { name: string; age: number }
	readonly tuple: readonly [{ name: string; age: number }, number?, ...{ name: string; age: number }[]]
	readonly list: readonly { name: string; age: number }[]
	readonly union: { kind: 'person'; person: { name: string; age: number } } | { kind: 'empty' }
}
type DeepCheck = Expect<Equal<DeepDisplay, ExpectedDeep>>
type AnyInfer = Infer<Schema<any>>
type NonSchemaInfer = Infer<string>
type ValidationResult = SchemaValidation<string>
type AnyCheck = Expect<Equal<AnyInfer, any>>
type NonSchemaCheck = Expect<Equal<NonSchemaInfer, never>>
type ValidationResultCheck = Expect<Equal<ValidationResult, { valid: true; value: string } | { valid: false; errors: { path: (string | number)[]; messages: string[] }[] }>>
const validationResult: SchemaValidation<string> = types.text().validate('text')
type Expected37 = [
	${expected}
]
type LongTupleValue = Infer<typeof tuple37>
type LongTupleDisplay = LongTupleValue
type LongTupleCheck = Expect<Equal<LongTupleValue, Expected37>>
type LongTupleLengthCheck = Expect<Equal<LongTupleValue['length'], 37>>
type LongTuplePositionZeroCheck = Expect<Equal<LongTupleValue[0], string>>
type LongTuplePositionThirtySixCheck = Expect<Equal<LongTupleValue[36], string>>
type RuleArgumentsCheck = Expect<Equal<Parameters<typeof minimum.validate>[1], [number, (string | undefined)?]>>
type GeneratedRuleArgumentsCheck = Expect<Equal<Parameters<typeof chained.min>, [number, (string | undefined)?]>>
type ChainedValueCheck = Expect<Equal<Infer<typeof chained>, string>>
type ConfigArgumentsCheck = Expect<Equal<Parameters<typeof types.configured>, [string, (number | undefined)?]>>
type ConfigValueCheck = Expect<Equal<Infer<typeof configured>, string>>
type GenericBoxCheck = Expect<Equal<Infer<ReturnType<typeof types.box>>, { value: unknown }>>
`
}

function typeDisplay(program: ts.Program, fileName: string, alias: string): string {
	const source = program.getSourceFile(fileName)
	if (source === undefined) throw new Error(`Compiler did not load consumer ${alias}`)
	const declaration = source.statements.find(
		(statement): statement is ts.TypeAliasDeclaration =>
			ts.isTypeAliasDeclaration(statement) && statement.name.text === alias,
	)
	if (declaration === undefined) throw new Error(`Consumer type ${alias} was not found`)
	return program
		.getTypeChecker()
		.typeToString(
			program.getTypeChecker().getTypeAtLocation(declaration),
			declaration,
			ts.TypeFormatFlags.NoTruncation | ts.TypeFormatFlags.InTypeAlias,
		)
}

it('emits declarations and typechecks a strict consumer against source and emitted package exports', () => {
	const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
	const repositoryRoot = resolve(packageRoot, '../..')
	const temporaryRoot = mkdtempSync(resolve(tmpdir(), 'gorchestra-schema-f3-'))

	try {
		const packageOptions = readCompilerOptions(resolve(packageRoot, 'tsconfig.json'))
		const rootOptions = readCompilerOptions(resolve(repositoryRoot, 'tsconfig.json'))
		const importMetaTypes = ts.resolveModuleName(
			'vitest/importMeta',
			resolve(packageRoot, 'src/index.ts'),
			packageOptions,
			ts.sys,
		).resolvedModule?.resolvedFileName
		if (importMetaTypes === undefined) throw new Error('Unable to resolve Vitest importMeta declarations')
		const vitestTypes = resolve(dirname(importMetaTypes), 'dist/index.d.ts')
		const typeSupportFile = resolve(temporaryRoot, 'type-support.d.ts')
		const typeSupport = `declare global { interface ImportMeta { readonly vitest?: typeof import('${vitestTypes}') } }\nexport {}\n`
		writeFileSync(typeSupportFile, typeSupport)
		const emittedRoot = resolve(temporaryRoot, 'declarations')
		const sourceConsumerRoot = resolve(temporaryRoot, 'consumer/source')
		const declarationConsumerRoot = resolve(temporaryRoot, 'consumer/declarations')
		const sourceConsumerFile = resolve(sourceConsumerRoot, 'consumer.ts')
		const declarationConsumerFile = resolve(declarationConsumerRoot, 'consumer.ts')
		const sourcePackageLink = resolve(sourceConsumerRoot, 'node_modules/@gorchestra/schema')
		const emittedPackageLink = resolve(declarationConsumerRoot, 'node_modules/@gorchestra/schema')
		mkdirSync(resolve(sourceConsumerRoot, 'node_modules/@gorchestra'), { recursive: true })
		mkdirSync(resolve(declarationConsumerRoot, 'node_modules/@gorchestra'), { recursive: true })
		symlinkSync(packageRoot, sourcePackageLink, 'dir')
		const consumer = consumerSource('@gorchestra/schema')
		const typeProofConsumer = `${consumer}
const compatibleSubtypeControl = Type.composite({
  validate: (_value: string | number) => true,
  factory: create => () => create<number>(() => true),
})
const compatibleExactControl = Type.composite({
  rules: { min: minimum },
  validate: (_value: string) => true,
  factory: create => () => create<string>(() => true),
})
compatibleSubtypeControl.compile('compatibleSubtypeControl')()
compatibleExactControl.compile('compatibleExactControl')().min(1)
// @ts-expect-error Infer rejects values that are not Schema instances
type InvalidInference = Expect<Equal<Infer<string>, string>>
// @ts-expect-error asynchronous Rule validators are unsupported
new Rule({ validate: async (_value: string) => true })
// @ts-expect-error asynchronous composite factories are unsupported
Type.composite({ validate: (_value: number) => true, factory: create => async () => create<number>(() => true) })
// @ts-expect-error composite factories must return a Schema with generated methods
Type.composite({ rules: { min: minimum }, validate: (_value: string) => true, factory: _create => () => new Schema<string>(() => true) })
// @ts-expect-error composite factories must return a Schema
Type.composite({ validate: (_value: number) => true, factory: _create => () => ({}) })`
		writeFileSync(sourceConsumerFile, consumer)
		const sourceConsumerOptions: ts.CompilerOptions = {
			...rootOptions,
			composite: false,
			declaration: false,
			declarationMap: false,
			emitDeclarationOnly: false,
			incremental: false,
			noEmit: true,
			types: ['node', 'vitest/importMeta'],
			paths: {},
			baseUrl: packageRoot,
			ignoreDeprecations: '6.0',
		}
		delete sourceConsumerOptions.rootDir
		delete sourceConsumerOptions.tsBuildInfoFile
		const positiveTypeConsumer = `${typeProofConsumer}
Type.composite({ validate: (_value: number) => true, factory: create => () => create<number>(() => true) })`
		const positiveFile = resolve(sourceConsumerRoot, 'positive.ts')
		writeFileSync(positiveFile, positiveTypeConsumer)
		const positiveDiagnostics = diagnostics(
			ts.createProgram({ rootNames: [typeSupportFile, positiveFile], options: sourceConsumerOptions }),
		)
		expect(positiveDiagnostics, positiveDiagnostics.join('\\n')).toEqual([])
		const negativeTypeConsumer = `${typeProofConsumer}
Type.composite({ rules: { min: minimum }, validate: (_value: string) => true, factory: _create => () => new Schema<string>(() => true) })`
		const negativeFile = resolve(sourceConsumerRoot, 'negative.ts')
		writeFileSync(negativeFile, negativeTypeConsumer)
		const negativeDiagnostics = diagnostics(
			ts.createProgram({ rootNames: [typeSupportFile, negativeFile], options: sourceConsumerOptions }),
		)
		expect(negativeDiagnostics).toHaveLength(1)
		expect(negativeDiagnostics[0]).toContain("Property 'min' is missing in type")
		const generatedMethodControlFile = resolve(sourceConsumerRoot, 'generated-method-control.ts')
		writeFileSync(
			generatedMethodControlFile,
			`${typeProofConsumer}
Type.composite({ rules: { min: minimum }, validate: (_value: string) => true, factory: create => () => create<string>(() => true) })`,
		)
		const generatedMethodControlDiagnostics = diagnostics(
			ts.createProgram({
				rootNames: [typeSupportFile, generatedMethodControlFile],
				options: sourceConsumerOptions,
			}),
		)
		expect(generatedMethodControlDiagnostics, generatedMethodControlDiagnostics.join('\\n')).toEqual([])
		const incompatibleFactoryFile = resolve(sourceConsumerRoot, 'incompatible-factory.ts')
		writeFileSync(
			incompatibleFactoryFile,
			`${typeProofConsumer}
Type.composite({ validate: (_value: number) => true, factory: create => () => create<string>(() => true) })`,
		)
		const incompatibleFactoryDiagnostics = diagnostics(
			ts.createProgram({ rootNames: [typeSupportFile, incompatibleFactoryFile], options: sourceConsumerOptions }),
		)
		expect(incompatibleFactoryDiagnostics).toHaveLength(1)
		expect(incompatibleFactoryDiagnostics[0]).toContain("Type 'string' is not assignable to type 'number'")
		writeFileSync(sourceConsumerFile, consumerSource('@gorchestra/schema'))
		writeFileSync(declarationConsumerFile, consumerSource('@gorchestra/schema'))

		const emitterOptions: ts.CompilerOptions = {
			...packageOptions,
			composite: false,
			declaration: true,
			declarationMap: false,
			emitDeclarationOnly: true,
			incremental: false,
			noEmit: false,
			outDir: emittedRoot,
			rootDir: packageRoot,
			sourceMap: false,
		}
		delete emitterOptions.tsBuildInfoFile
		const sourceFile = resolve(packageRoot, 'src/index.ts')
		const emitter = ts.createProgram({ rootNames: [sourceFile], options: emitterOptions })
		const emitterDiagnostics = diagnostics(emitter)
		const emitResult = emitter.emit()
		const emitDiagnostics = emitResult.diagnostics.map((diagnostic) =>
			ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'),
		)
		expect(emitterDiagnostics, emitterDiagnostics.join('\n')).toEqual([])
		expect(emitResult.emitSkipped).toBe(false)
		expect(emitDiagnostics, emitDiagnostics.join('\n')).toEqual([])

		const declarationFiles = listFiles(emittedRoot)
			.filter((fileName) => fileName.endsWith('.d.ts'))
			.map((fileName) => ({
				path: relative(emittedRoot, fileName).split(sep).join('/'),
				sha256: sha256(readFileSync(fileName, 'utf8')),
			}))
			.sort((left, right) => left.path.localeCompare(right.path))
		const sourceModuleNames = new Set(
			emitter
				.getSourceFiles()
				.filter(({ fileName }) => fileName.startsWith(resolve(packageRoot, 'src') + '/'))
				.map(({ fileName }) => relative(packageRoot, fileName).replace(/\.ts$/u, '.d.ts').split(sep).join('/')),
		)
		expect(declarationFiles.map(({ path }) => path).sort()).toEqual([...sourceModuleNames].sort())
		expect(declarationFiles.every(({ sha256: hash }) => /^[0-9a-f]{64}$/.test(hash))).toBe(true)
		writeFileSync(
			resolve(emittedRoot, 'package.json'),
			JSON.stringify({ type: 'module', exports: { '.': './src/index.d.ts' } }),
		)
		symlinkSync(emittedRoot, emittedPackageLink, 'dir')
		const sourceDeclarationConsumer = consumerSource('@gorchestra/schema')
		writeFileSync(declarationConsumerFile, sourceDeclarationConsumer)

		const consumerOptions: ts.CompilerOptions = {
			...rootOptions,
			composite: false,
			declaration: false,
			declarationMap: false,
			emitDeclarationOnly: false,
			incremental: false,
			types: [],
			paths: {},
			moduleResolution: ts.ModuleResolutionKind.Bundler,
			customConditions: [],
			noEmit: true,
			baseUrl: packageRoot,
			ignoreDeprecations: '6.0',
		}
		delete consumerOptions.rootDir
		delete consumerOptions.tsBuildInfoFile
		const sourceConsumer = ts.createProgram({
			rootNames: [typeSupportFile, sourceConsumerFile],
			options: consumerOptions,
		})
		const declarationConsumer = ts.createProgram({
			rootNames: [typeSupportFile, declarationConsumerFile],
			options: consumerOptions,
		})
		const sourceDiagnostics = diagnostics(sourceConsumer)
		const declarationDiagnostics = diagnostics(declarationConsumer)
		expect(sourceDiagnostics).toEqual([])
		expect(declarationDiagnostics, declarationDiagnostics.join('\n')).toEqual([])

		const sourceResolution = moduleResolution('@gorchestra/schema', sourceConsumerFile, consumerOptions)
		const declarationResolution = moduleResolution('@gorchestra/schema', declarationConsumerFile, consumerOptions)
		expect(
			sourceResolution === undefined ? undefined : relative(packageRoot, sourceResolution).split(sep).join('/'),
		).toBe('src/index.ts')
		expect(
			declarationResolution === undefined
				? undefined
				: relative(emittedRoot, declarationResolution).split(sep).join('/'),
		).toBe('src/index.d.ts')

		const sourceDisplays = {
			deep: typeDisplay(sourceConsumer, sourceConsumerFile, 'DeepDisplay'),
			tuple37: typeDisplay(sourceConsumer, sourceConsumerFile, 'LongTupleDisplay'),
			expectedDeep: typeDisplay(sourceConsumer, sourceConsumerFile, 'ExpectedDeep'),
			expectedTuple37: typeDisplay(sourceConsumer, sourceConsumerFile, 'Expected37'),
		}
		const declarationDisplays = {
			deep: typeDisplay(declarationConsumer, declarationConsumerFile, 'DeepDisplay'),
			tuple37: typeDisplay(declarationConsumer, declarationConsumerFile, 'LongTupleDisplay'),
			expectedDeep: typeDisplay(declarationConsumer, declarationConsumerFile, 'ExpectedDeep'),
			expectedTuple37: typeDisplay(declarationConsumer, declarationConsumerFile, 'Expected37'),
		}
		expect(sourceDisplays.deep).toBe(sourceDisplays.expectedDeep)
		expect(sourceDisplays.tuple37).toBe(sourceDisplays.expectedTuple37)
		expect(declarationDisplays.deep).toBe(declarationDisplays.expectedDeep)
		expect(declarationDisplays.tuple37).toBe(declarationDisplays.expectedTuple37)
		expect(declarationDisplays.deep).toBe(sourceDisplays.deep)
		expect(declarationDisplays.tuple37).toBe(sourceDisplays.tuple37)

		const evidence = {
			compiler: { package: 'typescript', version: ts.version },
			emitterOptions: {
				declaration: emitterOptions.declaration,
				declarationMap: emitterOptions.declarationMap,
				emitDeclarationOnly: emitterOptions.emitDeclarationOnly,
				noEmit: emitterOptions.noEmit,
				strict: emitterOptions.strict,
				exactOptionalPropertyTypes: emitterOptions.exactOptionalPropertyTypes,
				target: emitterOptions.target === undefined ? undefined : ts.ScriptTarget[emitterOptions.target],
				module: emitterOptions.module === undefined ? undefined : ts.ModuleKind[emitterOptions.module],
				moduleResolution:
					emitterOptions.moduleResolution === undefined
						? undefined
						: ts.ModuleResolutionKind[emitterOptions.moduleResolution],
				rootDir: relative(repositoryRoot, emitterOptions.rootDir ?? packageRoot)
					.split(sep)
					.join('/'),
				outDir: '<temporary>/declarations',
			},
			declarations: declarationFiles,
			imports: {
				source: { specifier: '@gorchestra/schema', resolvesTo: 'libs/schema/src/index.ts' },
				declarations: { specifier: '@gorchestra/schema', resolvesTo: 'src/index.d.ts' },
			},
			consumers: {
				source: {
					diagnostics: sourceDiagnostics,
					deepDisplay: sourceDisplays.deep,
					tuple37Display: sourceDisplays.tuple37,
				},
				declarations: {
					diagnostics: declarationDiagnostics,
					deepDisplay: declarationDisplays.deep,
					tuple37Display: declarationDisplays.tuple37,
				},
			},
		}
		expect(evidence.compiler.version).toBe('6.0.3')
		process.stdout.write(`[schema-f3-declaration-evidence] ${JSON.stringify(evidence)}\n`)
	} finally {
		rmSync(temporaryRoot, { recursive: true, force: true })
		expect(existsSync(temporaryRoot)).toBe(false)
	}
}, 20_000)
