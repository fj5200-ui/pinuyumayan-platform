package tw.pinuyumayan.search

import android.content.Context
import android.util.AtomicFile
import java.io.File
import java.io.IOException

/** Kept outside Android backup; never sent to the API, logs or another account. */
class DeviceSearchHistory(
    context: Context,
    private val scope: SearchHistoryScope
) : RecentSearchStore {
    constructor(context: Context) : this(context, SearchHistoryScope.PublicSearch)

    private val file = AtomicFile(File(context.applicationContext.noBackupFilesDir, scope.filename))
    @Synchronized override fun read(): RecentSearchState {
        if (!file.baseFile.exists() && !File(file.baseFile.path + ".bak").exists()) return RecentSearchState()
        return runCatching {
            require(file.baseFile.length() <= RecentSearchPolicy.MAX_BYTES)
            val state = RecentSearchPolicy.decode(file.readFully().toString(Charsets.UTF_8), System.currentTimeMillis(), scope)
            // Prune expired records on disk as well as from the visible list.
            write(state)
            state
        }.getOrElse {
            // A failed/corrupt store cannot silently enable collection.
            RecentSearchState()
        }
    }

    @Synchronized override fun write(state: RecentSearchState) {
        if (!state.enabled) {
            file.delete()
            if (file.baseFile.exists() || File(file.baseFile.path + ".bak").exists())
                throw IOException("Cannot clear local search history")
            return
        }
        val bytes = RecentSearchPolicy.encode(state, System.currentTimeMillis(), scope).toByteArray(Charsets.UTF_8)
        val stream = file.startWrite()
        try { stream.write(bytes); file.finishWrite(stream) }
        catch (failure: Exception) { file.failWrite(stream); throw failure }
    }
}
