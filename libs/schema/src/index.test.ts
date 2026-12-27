import { expect, it } from 'vitest'

import { Argument } from './arguments.js'
import { ArgumentValue } from './argumentValues.js'
import { Codec } from './codecs.js'
import { ExecutionContext } from './execution.js'
import { Guarantee } from './guarantees.js'
import * as api from './index.js'
import { Language } from './languages.js'
import { Rule } from './rules.js'
import { Schema } from './schemas.js'
import { Type } from './types.js'
import { Use } from './uses.js'
import { ValidationContext, ValidationError, Validator } from './validators.js'

it('wires the public building blocks without exporting implementation helpers', () => {
	expect({ ...api }).toEqual({
		Argument,
		ArgumentValue,
		Codec,
		ExecutionContext,
		Guarantee,
		Language,
		Rule,
		Schema,
		Type,
		Use,
		ValidationContext,
		ValidationError,
		Validator,
	})
})
