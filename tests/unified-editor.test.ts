import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { routes } from '../src/ui/routes.ts';

test('every “open”, “new” and example route leads to the one main editor', () => {
  // Library cards, recent projects and the dashboard all use projectHref → routes.editProject.
  assert.match(readFileSync(path.join(process.cwd(), 'src/ui/projects/useProjects.ts'), 'utf8'), /return routes\.editProject\(project\.id\);/);
  assert.equal(routes.editProject('a b'), '/configure?rfqProject=a%20b');
  assert.equal(routes.newProject, '/configure?new=1');
  assert.equal(routes.mylineExample, '/configure?example=myline');
  assert.equal(routes.quickRfq(), '/');
  assert.equal(routes.documents('x'), '/documents?rfqProject=x');
});

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap(name => {
    const full = path.join(dir, name);
    return statSync(full).isDirectory() ? sourceFiles(full) : /\.(tsx?|css)$/.test(name) ? [full] : [];
  });
}

test('no source links to the removed Quick RFQ wizard, its draft store or old "/?new" routes', () => {
  const offenders: string[] = [];
  for (const file of sourceFiles(path.join(process.cwd(), 'src'))) {
    const text = readFileSync(file, 'utf8');
    if (/light-forge-configurator-drafts|ConfiguratorSteps|lf-config-steps|['"`]\/\?(new|rfqProject)=/.test(text)) offenders.push(file);
  }
  assert.deepEqual(offenders, []);
});

test('internal routes never open a new tab', () => {
  const offenders: string[] = [];
  for (const file of sourceFiles(path.join(process.cwd(), 'src'))) {
    const text = readFileSync(file, 'utf8');
    for (const match of text.matchAll(/<(?:a|Link)\b[^>]*\bhref=\{?["'`](\/[^"'`]*)["'`]\}?[^>]*target=["']_blank["']/g))
      offenders.push(`${path.basename(file)}: ${match[1]}`);
  }
  assert.deepEqual(offenders, []);
});
