export async function ensureFixtureModel(p, until) {
  const selector = p
    .getByRole('button', { name: 'Select a model' })
    .first();
  if (
    (await selector.count()) &&
    !(await selector.innerText()).includes('fixture-model')
  ) {
    await selector.click();
    // 0.9.0-rc1 uses a tree for endpoints and options for leaf models.
    const endpoint = { name: /^StreamTrust Fixture(?:\s*selected)?$/ };
    await p.getByRole('option', endpoint).or(p.getByRole('treeitem', endpoint)).click();
    const model = p.getByRole('option', { name: /^fixture-model(?:\s*selected)?$/ });
    await until(async () => await model.isVisible() ||
      (await selector.innerText()).includes('fixture-model'), 'fixture model option');
    if (await model.isVisible()) await model.click();
  }
  // Selected options include a screen-reader "selected" suffix.
  // Confirm asynchronous selection before submitting the scenario prompt.
  await until(
    async () => (await selector.innerText()).includes('fixture-model'),
    'fixture model ready',
  );
}
