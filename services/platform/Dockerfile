# Corporate platform stand-in (ADR 0021). Built from this directory; tests run in CI and in
# `pnpm check`, not here (they read the contract from ../../protocol).
FROM eclipse-temurin:21-jdk AS build
WORKDIR /src
# Wrapper and build scripts first, so dependencies are cached until they change
COPY gradlew settings.gradle.kts build.gradle.kts ./
COPY gradle gradle
RUN ./gradlew --no-daemon dependencies -q > /dev/null
COPY src src
RUN ./gradlew --no-daemon bootJar -x test -q

FROM eclipse-temurin:21-jre
RUN useradd --system --uid 10001 platform
USER platform
COPY --from=build /src/build/libs/platform.jar /app/platform.jar
EXPOSE 3400
ENTRYPOINT ["java", "-jar", "/app/platform.jar"]
