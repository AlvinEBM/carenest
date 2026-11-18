// =================================================================
// Configuración de Jest (pruebas automatizadas)
//
//   npm test                  → unitarias + integración
//   npm run test:unit         → solo unitarias (no necesita MySQL)
//   npm run test:integracion  → integración contra MySQL real
//   npm run test:cobertura    → reporte de cobertura (carpeta coverage/)
// =================================================================
const base = {
    preset: 'ts-jest',
    testEnvironment: 'node',
    transform: {
        '^.+\\.ts$': ['ts-jest', { tsconfig: 'tsconfig.test.json' }],
    },
    setupFiles: ['<rootDir>/tests/helpers/entorno.ts'],
};

module.exports = {
    projects: [
        {
            ...base,
            displayName: 'unitarias',
            testMatch: ['<rootDir>/tests/unit/**/*.test.ts'],
        },
        {
            ...base,
            displayName: 'integracion',
            testMatch: ['<rootDir>/tests/integracion/**/*.test.ts'],
            globalSetup: '<rootDir>/tests/helpers/globalSetup.ts',
        },
    ],
    // Cobertura de TODO el código fuente (igual que SonarQube).
    // Solo se excluye el arranque del servidor y la programación de
    // los cron: no tienen lógica propia (la lógica que ejecutan está en
    // los servicios, que sí se prueban). Las mismas exclusiones están
    // en sonar-project.properties (sonar.coverage.exclusions).
    collectCoverageFrom: [
        'src/**/*.ts',
        '!src/main.ts',
        '!src/jobs/**',
    ],
    coverageReporters: ['text-summary', 'html', 'lcov'],
};
