#!/usr/bin/env bash
set -euo pipefail
repo="$(cd "$(dirname "$0")/../.." && pwd -P)"
stage=/srv/pinuyumayan-validation/takeover-android-communication-20261209
work="$stage/native-final-classes"
mkdir -p "$work"
cp="/opt/junit.jar:/opt/hamcrest.jar:/opt/gson.jar:/opt/kotlinc/lib/kotlin-stdlib.jar:/var/lib/pinuyumayan-emulator/.gradle/caches/modules-2/files-2.1/org.jetbrains.kotlinx/kotlinx-coroutines-core-jvm/1.10.2/4a9f78ef49483748e2c129f3d124b8fa249dafbf/kotlinx-coroutines-core-jvm-1.10.2.jar"
exclude_main='CommunicationScreen|AndroidCommunicationOutbox|AndroidKeystoreBox|AndroidSyncJournalStore|DictionaryCorpusCatalog|DictionaryRecentSearches|DictionaryRelatedWords|DictionaryScreen|LearnScreens|LearnViewModel|PublicWebNavigation|DeviceSearchHistory|PublicSearchScreen|PublicDictionary\.|KnowledgeWebNavigation|SearchState\.|SearchWebLink'
exclude_test='PublicDictionaryTest|DictionarySearchHistoryTest|KnowledgeWebNavigationTest|SearchStateTest|SearchWebLinkTest|LivePublicApiProbeTest|PrivateValidationApiTest'
find "$repo/apps/android/language-core/src/main" "$repo/apps/android/media-core/src/main" -name '*.kt' | grep -vE "$exclude_main" > "$work/sources.txt"
find "$repo/apps/android/language-core/src/test" "$repo/apps/android/media-core/src/test" -name '*.kt' | grep -vE "$exclude_test" >> "$work/sources.txt"
printf '%s\n' "$repo/tests/android-communication/CommunicationLiveProbe.kt" >> "$work/sources.txt"
/opt/kotlinc/bin/kotlinc @"$work/sources.txt" -cp "$cp" -d "$work/classes"
classes="$(cd "$work/classes" && find . -name '*Test.class' ! -name '*\$*' | sed 's|^\./||;s|\.class$||;s|/|.|g' | sort)"
java -cp "$work/classes:$cp" org.junit.runner.JUnitCore $classes
java -cp "$work/classes:$cp" tw.pinuyumayan.communication.CommunicationLiveProbeKt
