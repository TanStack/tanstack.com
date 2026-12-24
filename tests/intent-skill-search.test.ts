import assert from 'node:assert/strict'
import test from 'node:test'
import postgres from 'postgres'
import { assertBuilderTestDatabaseUrl } from './helpers/builder-test-database'

const databaseUrl = process.env.BUILDER_SCHEMA_TEST_DATABASE_URL

test(
  'skill search only finds the latest synced version of verified packages',
  { skip: databaseUrl ? false : 'Set BUILDER_SCHEMA_TEST_DATABASE_URL' },
  async (t) => {
    assert.ok(databaseUrl)
    assertBuilderTestDatabaseUrl(databaseUrl)
    // Other suites reset the public schema, so use a separate one.
    const url = new URL(databaseUrl)
    url.searchParams.set('options', '-c search_path=intent_skill_search_test')
    process.env.DATABASE_URL = url.href
    const admin = postgres(databaseUrl, { max: 1, onnotice: () => {} })
    const { db } = await import('../src/db/client')
    const { getLatestIntentVersionSkillSummaries, searchSkills } =
      await import('../src/utils/intent-db.server')

    const find = async (query: string, limit?: number) =>
      (await searchSkills(query, limit)).map(
        (hit) => `${hit.packageName}@${hit.version} ${hit.skillName}`,
      )

    try {
      await admin.unsafe(`
        drop schema if exists intent_skill_search_test cascade;
        create schema intent_skill_search_test;
        set search_path = intent_skill_search_test;
        create table intent_packages (
          name text primary key, verified boolean not null
        );
        create table intent_package_versions (
          id integer primary key, package_name text not null,
          version text not null, published_at timestamptz,
          sync_status text not null
        );
        create table intent_skill_content (
          content_hash text primary key, content text not null
        );
        create table intent_skills (
          id integer primary key generated always as identity,
          package_version_id integer not null, name text not null,
          description text, type text, framework text,
          content_hash text not null, line_count integer not null default 1
        );
        insert into intent_packages values
          ('history', true), ('prerelease', true), ('undated', true),
          ('tied', true), ('emptied', true), ('queued', true),
          ('unverified', false);
        insert into intent_package_versions values
          (1, 'history', '1.0.0', '2026-01-01', 'synced'),
          (2, 'history', '1.1.0', '2026-01-02', 'synced'),
          (3, 'history', '1.2.0', '2026-01-03', 'synced'),
          (10, 'prerelease', '2.0.0-beta.1', '2026-01-03', 'synced'),
          (11, 'prerelease', '1.0.0', '2026-01-01', 'synced'),
          (20, 'undated', '1.0.0', '2026-01-01', 'synced'),
          (21, 'undated', '1.1.0', null, 'synced'),
          (30, 'tied', '1.0.0', '2026-01-01', 'synced'),
          (31, 'tied', '1.0.1', '2026-01-01', 'synced'),
          (40, 'emptied', '1.0.0', '2026-01-01', 'synced'),
          (41, 'emptied', '2.0.0', '2026-01-02', 'synced'),
          (50, 'queued', '1.0.0', '2026-01-01', 'synced'),
          (51, 'queued', '1.1.0', '2026-01-02', 'pending'),
          (52, 'queued', '1.2.0', '2026-01-03', 'failed'),
          (60, 'unverified', '1.0.0', '2026-01-01', 'synced');
        insert into intent_skill_content values
          ('current', 'Shared BODY text, 50% done'),
          ('removed', 'Retired body text');
        insert into intent_skills
          (package_version_id, name, description, content_hash)
        select id, 'setup', 'Set up ' || package_name,
          case when id in (1, 2) then 'removed' else 'current' end
        from intent_package_versions where id <> 41;
        insert into intent_skills
          (package_version_id, name, description, content_hash)
        values
          (2, 'dropped_skill', null, 'removed'),
          (3, 'caching', null, 'current');
      `)

      const latest = [
        'history@1.2.0 caching',
        'history@1.2.0 setup',
        'prerelease@2.0.0-beta.1 setup',
        'queued@1.0.0 setup',
        'tied@1.0.1 setup',
        'undated@1.0.0 setup',
      ]

      await t.test(
        'returns each skill once, from the latest version',
        async () => assert.deepEqual(await find('shared body'), latest),
      )
      await t.test(
        'uses the same latest version as the directory',
        async () => {
          const summaries = await getLatestIntentVersionSkillSummaries()
          assert.deepEqual(
            summaries
              .flatMap((summary) =>
                summary.skillNames.map(
                  (name) =>
                    `${summary.packageName}@${summary.latestVersion} ${name}`,
                ),
              )
              .sort(),
            latest,
          )
        },
      )
      await t.test('ignores text and skills only in old versions', async () => {
        assert.deepEqual(await find('retired'), [])
        assert.deepEqual(await find('dropped_skill'), [])
      })
      await t.test('matches names and descriptions', async () => {
        assert.deepEqual(await find('CACHING'), ['history@1.2.0 caching'])
        assert.deepEqual(await find('up tied'), ['tied@1.0.1 setup'])
      })
      await t.test('applies the limit after sorting', async () =>
        assert.deepEqual(await find('body', 2), latest.slice(0, 2)),
      )
      await t.test('keeps % and _ as wildcards', async () => {
        assert.deepEqual(await find('50% done'), latest)
        assert.deepEqual(await find('cach_ng'), ['history@1.2.0 caching'])
      })
    } finally {
      await db.$client.end()
      await admin.unsafe(
        'drop schema if exists intent_skill_search_test cascade',
      )
      await admin.end()
    }
  },
)
