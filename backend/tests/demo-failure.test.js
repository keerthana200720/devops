test('controlled demo failure guard', () => {
  if (process.env.AUTODEPLOY_SIMULATE_TEST_FAILURE === '1') {
    throw new Error('Intentional failure requested by the pipeline fail demonstration command.');
  }
  expect(true).toBe(true);
});
