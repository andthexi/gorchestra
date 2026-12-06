import { PipeError, v } from 'valleyed'

import {
	nonblank,
	nodeAST,
	strictObject,
	type LocalNodeAST,
	type PreparedNodeAST,
	type PreparedLocalNodeAST,
} from '../ast'
import { Node, nodeDefinition, type AnyNode } from '../node'
import { validateStructure, compileSequences, captureImports } from './preparation'
import { Scope } from './scope'

export type BackendLoadRequest = { module: string } & (
	| { selector?: never; version?: never }
	| { selector: string; version?: never }
	| { selector?: never; version: string }
)

export type BackendLoadResult =
	| { status: 'success'; version: string; exports: Record<string, unknown> }
	| { status: 'not-found' }
	| { status: 'failure'; error: string }

export type RegistryBackend = {
	load(request: BackendLoadRequest): BackendLoadResult | PromiseLike<BackendLoadResult>
}

export type ResolutionError = { code: 'validation'; pipeError: PipeError } | { code: 'resolution'; message: string }

export type ResolveResult =
	{ status: 'success'; node: AnyNode; ast: PreparedNodeAST } | { status: 'failure'; error: ResolutionError }

const validateBackend = v.compile(
	v.object({
		load: v.custom<RegistryBackend['load']>((value) => typeof value === 'function', 'Invalid backend load'),
	}),
)
const validateDependencies = v.compile(
	strictObject({
		backends: v.array(
			v.define<RegistryBackend, RegistryBackend>((value) => {
				const result = validateBackend(value)
				return result instanceof PipeError ? result : value
			}),
		),
	}),
	{ allErrors: true },
)
const validateAST = v.compile(nodeAST, { allErrors: true })
const validateExportShape = v.compile(v.object({}))
const validateExports = v.compile(
	v.record(
		v.string(),
		v.any<unknown>().pipe((value) => ({ value })),
	),
	{ allErrors: true },
)
const validateBackendResult = v.compile(
	v.or([
		strictObject({
			status: v.eq('success'),
			version: nonblank,
			exports: v.define<Record<string, unknown>, Record<string, unknown>>((value) => {
				const shape = validateExportShape(value)
				if (shape instanceof PipeError) return shape
				const exports = { ...value }
				const result = validateExports(exports)
				return result instanceof PipeError ? result : exports
			}),
		}),
		strictObject({ status: v.eq('not-found') }),
		strictObject({ status: v.eq('failure'), error: v.string() }),
	]),
	{ allErrors: true },
)
const validateNode = v.compile(
	v.custom<AnyNode>((value) => {
		if (!(value instanceof Node)) return false
		try {
			nodeDefinition(value)
			return true
		} catch {
			return false
		}
	}, 'Export is not a Node'),
)

type LoadedModule = Readonly<{ version: string; exports: Readonly<Record<string, unknown>> }>
type Acquisition =
	{ status: 'success'; module: LoadedModule } | { status: 'not-found' } | { status: 'failure'; message: string }

export class Registry {
	readonly #backends: readonly RegistryBackend[]
	readonly #modules = new Map<string, LoadedModule>()
	readonly #inFlight = new Map<string, Promise<Acquisition>>()

	constructor(dependencies: { backends: readonly RegistryBackend[] }) {
		try {
			const parsed = validateDependencies(dependencies)
			if (parsed instanceof PipeError) {
				throw new TypeError('Invalid Registry dependencies')
			}
			this.#backends = Object.freeze([...parsed.backends])
		} catch {
			throw new TypeError('Invalid Registry dependencies')
		}
	}

	async resolve(ast: unknown): Promise<ResolveResult> {
		try {
			const parsed = validateAST(structuredClone(ast))
			if (parsed instanceof PipeError)
				return { status: 'failure', error: { code: 'validation', pipeError: parsed } }
			const structure = validateStructure(parsed)
			if (structure instanceof PipeError)
				return { status: 'failure', error: { code: 'validation', pipeError: structure } }
			const captured = new Map<string, Promise<Acquisition>>()
			const imports: Record<string, AnyNode> = {}
			const errors: PipeError[] = []
			const acquire = async (reference: Extract<LocalNodeAST, { type: 'reference' }>) => {
				const request: BackendLoadRequest =
					reference.version !== undefined
						? { module: reference.module, version: reference.version }
						: reference.selector !== undefined
							? { module: reference.module, selector: reference.selector }
							: { module: reference.module }
				const loaded = await this.#acquire(request, captured)
				switch (loaded.status) {
					case 'failure':
						return {
							status: 'failure' as const,
							error: { code: 'resolution' as const, message: loaded.message },
						}
					case 'not-found':
						return PipeError.root('Module not found', reference.module, 'module')
					case 'success': {
						if (!Object.hasOwn(loaded.module.exports, reference.export))
							return PipeError.root('Export not found', reference.export, 'export')
						const node = validateNode(loaded.module.exports[reference.export])
						if (node instanceof PipeError) return PipeError.wrap('export', node)
						return {
							status: 'success' as const,
							node,
							ast: {
								type: 'reference' as const,
								module: reference.module,
								export: reference.export,
								version: loaded.module.version,
							},
						}
					}
					default:
						throw new TypeError('Unsupported acquisition result')
				}
			}
			switch (parsed.type) {
				case 'reference': {
					const result = await acquire(parsed)
					return result instanceof PipeError
						? { status: 'failure', error: { code: 'validation', pipeError: result } }
						: result
				}
				case 'sequence': {
					const definitions: Record<string, PreparedLocalNodeAST> = {}
					const failure = await captureImports(
						parsed.definitions ?? {},
						acquire,
						definitions,
						imports,
						errors,
					)
					if (failure !== undefined) return failure
					const contracts = compileSequences(parsed, imports, errors)
					if (errors.length > 0)
						return {
							status: 'failure',
							error: { code: 'validation', pipeError: PipeError.rootFrom(errors) },
						}
					const scope = new Scope(definitions, imports, contracts)
					for (const name of Object.keys(definitions)) scope.get(name)
					const node = scope.build(parsed)
					const { definitions: authoredDefinitions, ...root } = parsed
					return {
						status: 'success',
						node,
						ast: structuredClone({
							...root,
							...(authoredDefinitions === undefined ? {} : { definitions }),
						}),
					}
				}
				default:
					throw new TypeError('Unsupported Node AST')
			}
		} catch {
			return { status: 'failure', error: { code: 'resolution', message: 'Node resolution failed' } }
		}
	}

	#acquire(request: BackendLoadRequest, captured: Map<string, Promise<Acquisition>>): Promise<Acquisition> {
		const key = JSON.stringify(
			request.version !== undefined
				? [request.module, 'exact', request.version]
				: request.selector !== undefined
					? [request.module, 'selector', request.selector]
					: [request.module, 'default'],
		)
		const retained = captured.get(key)
		if (retained) return retained
		if (request.version !== undefined) {
			const module = this.#modules.get(JSON.stringify([request.module, request.version]))
			if (module) {
				const cached = Promise.resolve<Acquisition>({ status: 'success', module })
				captured.set(key, cached)
				return cached
			}
		}
		const inFlight = this.#inFlight.get(key)
		if (inFlight) {
			captured.set(key, inFlight)
			return inFlight
		}
		const acquisition = Promise.resolve()
			.then(async (): Promise<Acquisition> => {
				for (const backend of this.#backends) {
					const loaded = validateBackendResult(await backend.load({ ...request }))
					if (loaded instanceof PipeError) return { status: 'failure', message: 'Invalid backend result' }
					switch (loaded.status) {
						case 'not-found':
							continue
						case 'failure':
							return { status: 'failure', message: loaded.error }
						case 'success': {
							if (request.version !== undefined && loaded.version !== request.version) {
								return { status: 'failure', message: 'Backend returned a different exact version' }
							}
							const exactKey = JSON.stringify([request.module, loaded.version])
							let module = this.#modules.get(exactKey)
							if (!module) {
								module = Object.freeze({
									version: loaded.version,
									exports: Object.freeze({ ...loaded.exports }),
								})
								this.#modules.set(exactKey, module)
							}
							return { status: 'success', module }
						}
						default:
							throw new TypeError('Unsupported backend result')
					}
				}
				return { status: 'not-found' }
			})
			.finally(() => this.#inFlight.delete(key))
		this.#inFlight.set(key, acquisition)
		captured.set(key, acquisition)
		return acquisition
	}
}
