import assert from 'node:assert/strict'
import test from 'node:test'
import {
  createBuilderProjectFromTemplateId,
  createBuilderTemplateProject,
} from '../src/utils/builder-project-draft'
import { builderExamples } from '../src/utils/builder-examples'

test('constructs blank and example builder projects', () => {
  for (const example of builderExamples) {
    const project = createBuilderTemplateProject(example)
    assert.deepEqual(createBuilderProjectFromTemplateId(example.id), project)
    assert.equal(project.title, example.title)
    assert.equal(project.description, example.description)
    assert.equal(project.initialFile, '/index.tsx')
    assert.equal(project.workspace.entry, '/index.tsx')
    assert.equal(project.workspace.environment, 'client')
    assert.deepEqual(project.workspace.files, {
      '/index.tsx': example.source,
    })
  }

  assert.equal(createBuilderProjectFromTemplateId('unknown'), undefined)
})
