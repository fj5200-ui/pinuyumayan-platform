#!/bin/bash
# JVM 回歸 runner（重現 docs/verification/r59-zai/scope.txt 配方）：
# kotlinc 單批編譯主程式+測試（排除無 android.jar 無法編譯的框架/Compose 類與活體 API 探測類），
# JUnitCore 實跑全部其餘測試類。主機無 Android SDK，僅 JVM 級驗證，不代表 APK/實機驗收。
set -uo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)/apps/android"
WORK=$(mktemp -d /tmp/jvm-reg.XXXXXX)
trap 'rm -rf -- "$WORK"' EXIT
COROUTINES=/var/lib/pinuyumayan-emulator/.gradle/caches/modules-2/files-2.1/org.jetbrains.kotlinx/kotlinx-coroutines-core-jvm/1.10.2/4a9f78ef49483748e2c129f3d124b8fa249dafbf/kotlinx-coroutines-core-jvm-1.10.2.jar
GSON=/var/lib/pinuyumayan-emulator/.gradle/caches/modules-2/files-2.1/com.google.code.gson/gson/2.11.0/527175ca6d81050b53bdd4c457a6d6e017626b0e/gson-2.11.0.jar
CP="/opt/junit.jar:/opt/hamcrest.jar:$COROUTINES:$GSON:/opt/kotlinc/lib/kotlin-stdlib.jar"
# 排除：Android 框架/Compose 相依（無 android.jar）與活體網路探測（隔離性）
EXCLUDE_MAIN='CommunicationScreen|AndroidCommunicationOutbox|AndroidKeystoreBox|AndroidSyncJournalStore|DictionaryCorpusCatalog|DictionaryRecentSearches|DictionaryRelatedWords|DictionaryScreen|LearnScreens|LearnViewModel|PublicWebNavigation|DeviceSearchHistory|PublicSearchScreen|PublicDictionary\.|KnowledgeWebNavigation|SearchState\.|SearchWebLink'
EXCLUDE_TEST='PublicDictionaryTest|DictionarySearchHistoryTest|KnowledgeWebNavigationTest|SearchStateTest|SearchWebLinkTest|LivePublicApiProbeTest|PrivateValidationApiTest'
find "$ROOT/language-core/src/main" "$ROOT/media-core/src/main" -name '*.kt' | grep -vE "$EXCLUDE_MAIN" > $WORK/sources.txt
find "$ROOT/language-core/src/test" "$ROOT/media-core/src/test" -name '*.kt' | grep -vE "$EXCLUDE_TEST" >> $WORK/sources.txt
echo "sources: $(wc -l < $WORK/sources.txt)"
/opt/kotlinc/bin/kotlinc @$WORK/sources.txt -cp "$CP" -d $WORK/classes 2>"$WORK/compile.log"
RC=$?
if [ $RC -ne 0 ]; then echo "COMPILE FAILED rc=$RC"; tail -20 "$WORK/compile.log"; exit 1; fi
CLASSES=$(cd $WORK/classes && find . -name '*Test.class' ! -name '*\$*' | sed 's|^\./||;s|\.class$||;s|/|.|g' | sort)
echo "test classes ($(echo "$CLASSES" | wc -l)): $CLASSES"
java -cp "$WORK/classes:$CP" org.junit.runner.JUnitCore $CLASSES
RC=$?
echo "junit rc=$RC"
exit $RC
