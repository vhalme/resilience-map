// Corporate supply-chain platform, synthetic stand-in (ADR 0021, SPEC C2a).
// Kotlin pinned to the version Spring Boot 4.2 manages, so compiler and stdlib agree.
plugins {
    kotlin("jvm") version "2.4.21"
    kotlin("plugin.spring") version "2.4.21"
    id("org.springframework.boot") version "4.2.0"
    id("io.spring.dependency-management") version "1.1.7"
}

group = "resmap"
version = "0.0.0"

java { toolchain { languageVersion = JavaLanguageVersion.of(21) } }

kotlin {
    compilerOptions {
        freeCompilerArgs.addAll("-Xjsr305=strict")
        allWarningsAsErrors = true
    }
}

repositories { mavenCentral() }

dependencies {
    implementation("org.springframework.boot:spring-boot-starter-webmvc")
    implementation("tools.jackson.module:jackson-module-kotlin")
    implementation("org.jetbrains.kotlin:kotlin-reflect")

    testImplementation("org.springframework.boot:spring-boot-starter-webmvc-test")
    testImplementation("org.jetbrains.kotlin:kotlin-test-junit5")
    // Checks responses against protocol/platform-api/v1.yaml (the contract)
    testImplementation("com.atlassian.oai:swagger-request-validator-core:3.0.0")
    testRuntimeOnly("org.junit.platform:junit-platform-launcher")
}

tasks.test {
    useJUnitPlatform()
    // The contract lives outside this project, shared with the Python ingest
    systemProperty("contract", rootDir.resolve("../../protocol/platform-api/v1.yaml").canonicalPath)
    inputs.file(rootDir.resolve("../../protocol/platform-api/v1.yaml"))
}

tasks.bootJar { archiveFileName = "platform.jar" }
