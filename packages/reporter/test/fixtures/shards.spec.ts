import { expect, test } from "@playwright/test";

for (const name of ["alpha", "bravo", "charlie", "delta"]) {
  test(`shard case ${name}`, () => {
    expect(name).toHaveLength(name.length);
  });
}
