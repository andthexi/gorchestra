import { ExecutionContext } from './execution.js'

export type Acceptance<Value> = <Mode extends boolean>(
	value: Value,
	ctx: ExecutionContext<Mode>,
) => Mode extends true ? boolean | PromiseLike<boolean> : boolean

export type ProofFn<Subject> = <Mode extends boolean = false>(
	subject: Subject,
	ctx: ExecutionContext<Mode>,
) => Mode extends true ? boolean | PromiseLike<boolean> : boolean
export type ProofCompiler<Args extends unknown[], Subject> = (...args: Args) => ProofFn<Subject>

export class Guarantee<Authoring extends (...args: never) => (...subject: never) => boolean | PromiseLike<boolean>> {
	readonly #compile: Authoring

	protected constructor(compile: Authoring) {
		this.#compile = compile
	}

	static compare<Authoring extends (...args: never) => (...subject: never) => boolean | PromiseLike<boolean>>(
		compile: Authoring,
	): Guarantee<Authoring> {
		return new Guarantee(compile)
	}

	static none(): Guarantee<ProofCompiler<unknown[], unknown>> {
		return Guarantee.compare(
			(..._args: unknown[]) =>
				() =>
					false,
		)
	}

	static finite<Args extends unknown[], Value>(
		domain: (...args: Args) => readonly Value[],
	): Guarantee<ProofCompiler<Args, Acceptance<Value>>> {
		return Guarantee.compare((...args: Args) => {
			const values = domain(...args)
			return <Mode extends boolean = false>(accepts: Acceptance<Value>, ctx?: ExecutionContext<Mode>) => {
				const context: ExecutionContext<boolean> = ctx ?? new ExecutionContext(false)
				const iterator = values[Symbol.iterator]()
				const visit = (): boolean | PromiseLike<boolean> => {
					for (let next = iterator.next(); !next.done; next = iterator.next()) {
						const accepted = context.map(accepts<boolean>(next.value, context), (result) => result === true)
						if (typeof accepted === 'boolean') {
							if (!accepted) return false
						} else {
							return accepted.then((result) => (result ? visit() : false))
						}
					}
					return true
				}
				return visit() as Mode extends true ? boolean | PromiseLike<boolean> : boolean
			}
		})
	}

	get compile(): Authoring {
		return this.#compile
	}
}
