// Flags a statement that drops a Result (a union whose every member has `ok`), with or
// without `await`. An explicit `void` is allowed.
const rule = {
  meta: {
    type: 'problem',
    schema: [],
    messages: { unused: 'This result can be a failure. Check `ok`.' },
  },
  create(context) {
    const services = context.sourceCode.parserServices
    return {
      ExpressionStatement({ expression }) {
        if (expression.type !== 'AwaitExpression' && expression.type !== 'CallExpression') return
        const type = services.getTypeAtLocation(expression)
        if (type.isUnion() && type.types.every((member) => member.getProperty('ok'))) {
          context.report({ node: expression, messageId: 'unused' })
        }
      },
    }
  },
}

export default rule
