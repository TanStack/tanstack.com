import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { fromCrossJSON, toCrossJSONAsync } from 'seroval'
import { transformWithOxc } from 'vite'
import {
  getRolldownWasiBindingSpecifier,
  getTanStackStartOxcRuntimeSpecifier,
  getWebContainerStartCommand,
  getWebContainerStartEnv,
  prepareTanStackStartWebContainerFiles,
  tanStackStartAsyncContextPluginSource,
  tanStackStartViteConfigPath,
} from '../src/utils/example-webcontainer-start'
import type { ExampleRuntime } from '../src/utils/example-workspace'

const startRuntime: ExampleRuntime = {
  type: 'webcontainer',
  compatibility: 'tanstack-start-async-context',
  install: { command: 'pnpm', args: ['install'] },
  start: { command: 'pnpm', args: ['run', 'dev'] },
}

describe('TanStack Start WebContainer compatibility', () => {
  test('aligns the Oxc helper runtime with Rolldown', () => {
    assert.equal(
      getTanStackStartOxcRuntimeSpecifier(
        JSON.stringify({
          dependencies: { '@oxc-project/types': '=0.133.0' },
        }),
      ),
      '@oxc-project/runtime@0.133.0',
    )
    assert.throws(() =>
      getTanStackStartOxcRuntimeSpecifier(JSON.stringify({ dependencies: {} })),
    )
  })

  test('installs the matching wasm32-wasi Rolldown binding', () => {
    assert.equal(
      getRolldownWasiBindingSpecifier(JSON.stringify({ version: '1.2.9' })),
      '@rolldown/binding-wasm32-wasi@1.2.9',
    )
    assert.throws(() => getRolldownWasiBindingSpecifier(JSON.stringify({})))
  })

  test('points Vite at the WASI binding in WebContainer', () => {
    assert.deepEqual(getWebContainerStartEnv(startRuntime), {
      __VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS: '.webcontainer-api.io',
      NAPI_RS_NATIVE_LIBRARY_PATH: '@rolldown/binding-wasm32-wasi',
      NITRO_DEV_RUNNER: 'self',
    })
    assert.deepEqual(
      getWebContainerStartEnv({
        type: 'webcontainer',
        install: { command: 'pnpm', args: ['install'] },
        start: { command: 'pnpm', args: ['run', 'dev'] },
      }),
      {
        __VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS: '.webcontainer-api.io',
      },
    )
  })

  test('mounts a hidden wrapper without changing the authored Vite config', () => {
    const authoredConfig = `export default { plugins: [{ name: 'authored' }] }`
    const files = prepareTanStackStartWebContainerFiles(
      {
        '/package.json': '{}',
        '/vite.config.ts': authoredConfig,
      },
      startRuntime,
    )

    assert.equal(files['/vite.config.ts'], authoredConfig)
    assert.match(
      files[tanStackStartViteConfigPath] ?? '',
      /import authoredConfig from "\.\.\/vite\.config\.ts"/,
    )
    assert.match(
      files[tanStackStartViteConfigPath] ?? '',
      /plugins: \[tanStackStartAsyncContextPlugin\(\)\]/,
    )
    assert.match(
      files[tanStackStartViteConfigPath] ?? '',
      /"@tanstack\/start\*\*"/,
    )
    assert.match(
      files[tanStackStartViteConfigPath] ?? '',
      /nitro: \{ devServer: \{ runner: 'self' \} \}/,
    )
    assert.equal(
      files['/.tanstack/async-context-plugin.mjs'],
      tanStackStartAsyncContextPluginSource,
    )
  })

  test('starts Vite with the hidden config only for the Start profile', () => {
    assert.deepEqual(getWebContainerStartCommand(startRuntime), {
      command: 'pnpm',
      args: ['run', 'dev', '--config', '.tanstack/vite.config.mjs'],
    })
    assert.deepEqual(
      getWebContainerStartCommand({
        ...startRuntime,
        start: { command: 'npm', args: ['run', 'dev'] },
      }),
      {
        command: 'npm',
        args: ['run', 'dev', '--', '--config', '.tanstack/vite.config.mjs'],
      },
    )

    assert.deepEqual(
      getWebContainerStartCommand({
        type: 'webcontainer',
        install: { command: 'npm', args: ['install'] },
        start: { command: 'npm', args: ['run', 'dev'] },
      }),
      { command: 'npm', args: ['run', 'dev'] },
    )
  })

  test('rejects unsupported Start configs and commands instead of guessing', () => {
    assert.throws(() =>
      prepareTanStackStartWebContainerFiles(
        { '/package.json': '{}' },
        startRuntime,
      ),
    )
    assert.throws(() =>
      prepareTanStackStartWebContainerFiles(
        {
          '/vite.config.ts': 'export default {}',
          [tanStackStartViteConfigPath]: 'reserved',
        },
        startRuntime,
      ),
    )
    assert.throws(() =>
      getWebContainerStartCommand({
        ...startRuntime,
        start: { command: 'vite', args: ['dev'] },
      }),
    )
  })

  test('only transforms server modules', async () => {
    const calls: Array<{
      code: string
      filename: string
      options: Record<string, unknown>
    }> = []
    const callsKey = `__tanstack_async_transform_calls_${Date.now()}`
    Reflect.set(globalThis, callsKey, calls)

    const executableSource = tanStackStartAsyncContextPluginSource.replace(
      `import { transformWithOxc } from 'vite'`,
      `const transformWithOxc = async (code, filename, options) => {
        globalThis[${JSON.stringify(callsKey)}].push({ code, filename, options })
        return {
          code: 'import helper from "@oxc-project/runtime/helpers/wrapAsyncGenerator"\\nlowered',
          map: { mappings: '' },
        }
      }`,
    )

    try {
      const moduleUrl = `data:text/javascript;base64,${Buffer.from(executableSource).toString('base64')}`
      const pluginModule = await import(moduleUrl)
      const plugin = pluginModule.tanStackStartAsyncContextPlugin()
      const serverContext = {
        environment: { config: { consumer: 'server' } },
      }
      const clientContext = {
        environment: { config: { consumer: 'client' } },
      }

      assert.equal(
        plugin.resolveId.handler.call(
          serverContext,
          pluginModule.serializableAsyncGeneratorRuntimeSpecifier,
          '/src/server.ts',
          {},
        ),
        pluginModule.serializableAsyncGeneratorRuntimeId,
      )
      assert.equal(
        plugin.resolveId.handler.call(
          clientContext,
          pluginModule.serializableAsyncGeneratorRuntimeSpecifier,
          '/src/client.ts',
          {},
        ),
        pluginModule.serializableAsyncGeneratorRuntimeId,
      )
      assert.equal(
        plugin.resolveId.handler.call(
          serverContext,
          pluginModule.oxcAsyncGeneratorRuntimeId,
          pluginModule.serializableAsyncGeneratorRuntimeId,
          {},
        ),
        undefined,
      )
      assert.match(
        plugin.load(pluginModule.serializableAsyncGeneratorRuntimeId),
        /Object\.defineProperty\(iterator, '_invoke', \{ enumerable: false \}\)/,
      )
      assert.equal(plugin.resolveId.order, 'pre')

      const clientResult = await plugin.transform.handler.call(
        clientContext,
        'export async function client() {}',
        '/src/client.ts',
        {},
      )
      assert.equal(clientResult, undefined)

      const serverResult = await plugin.transform.handler.call(
        serverContext,
        'export async function server() { await work() }',
        '/src/server.ts',
        {},
      )
      assert.deepEqual(serverResult, {
        code: 'import helper from "virtual:tanstack-webcontainer-serializable-async-generator"\nlowered',
        map: { mappings: '' },
      })
      assert.equal(calls.length, 1)
      assert.equal(calls[0]?.filename, '/src/server.ts')
      assert.deepEqual(calls[0]?.options, {
        target: 'es2016',
        sourcemap: true,
      })
    } finally {
      Reflect.deleteProperty(globalThis, callsKey)
    }
  })

  test('keeps lowered async generators serializable without changing their behavior', async () => {
    const executableSource = tanStackStartAsyncContextPluginSource.replace(
      `import { transformWithOxc } from 'vite'`,
      `const transformWithOxc = () => { throw new Error('Unexpected transform') }`,
    )
    const pluginUrl = `data:text/javascript;base64,${Buffer.from(executableSource).toString('base64')}`
    const pluginModule = await import(pluginUrl)
    const plugin = pluginModule.tanStackStartAsyncContextPlugin()
    const helperSource = plugin.load(
      pluginModule.serializableAsyncGeneratorRuntimeId,
    )
    const helperExecutableSource = helperSource.replace(
      `import wrapAsyncGenerator from ${JSON.stringify(pluginModule.oxcAsyncGeneratorRuntimeId)}`,
      `const wrapAsyncGenerator = (generator) => function () {
        const iterator = generator.apply(this, arguments)
        Object.defineProperty(iterator, '_invoke', {
          configurable: true,
          enumerable: true,
          value() {},
          writable: true,
        })
        return iterator
      }`,
    )
    const helperUrl = `data:text/javascript;base64,${Buffer.from(helperExecutableSource).toString('base64')}`
    const helperModule = await import(helperUrl)
    const createIterator = helperModule.default(async function* () {
      yield 1
      await Promise.resolve()
      yield 2
    })
    const iterator = createIterator()

    assert.equal(typeof iterator._invoke, 'function')
    assert.equal(
      Object.prototype.propertyIsEnumerable.call(iterator, '_invoke'),
      false,
    )
    assert.equal(iterator[Symbol.asyncIterator](), iterator)

    const serialized = await toCrossJSONAsync(iterator)
    const restored = fromCrossJSON<AsyncIterable<number>>(serialized, {})
    const values: Array<number> = []
    for await (const value of restored) values.push(value)

    assert.deepEqual(values, [1, 2])
  })

  test('lowers async generators to the Oxc helper the plugin replaces', async () => {
    const source = `
      globalThis.runStreamRequest = function runStreamRequest(
        storage,
        value,
        gate,
      ) {
        const iterator = (async function* () {
          await gate
          yield storage.getStore()
        })()
        return storage.run(value, () => iterator.next())
      }
    `
    const result = await transformWithOxc(source, '/stream.js', {
      target: 'es2016',
    })

    assert.match(result.code, /helpers\/wrapAsyncGenerator/)
    assert.doesNotMatch(result.code, /async function\*/)
  })
})
