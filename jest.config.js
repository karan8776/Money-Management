/** Unit tests for the pure TypeScript core (domain, sync, repos) run in Node. */
module.exports = {
  preset: 'jest-expo/node',
  roots: ['<rootDir>/src'],
  testMatch: ['**/*.test.ts'],
  moduleNameMapper: { '^@/(.*)$': '<rootDir>/src/$1' },
  transformIgnorePatterns: [
    'node_modules/(?!((jest-)?react-native|@react-native(-community)?)|expo(nent)?|@expo(nent)?/.*|@noble/.*|drizzle-orm)',
  ],
};
