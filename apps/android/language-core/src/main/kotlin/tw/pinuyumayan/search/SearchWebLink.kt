package tw.pinuyumayan.search

import java.net.URI
import tw.pinuyumayan.navigation.verifyPublicWebOrigin

internal fun SearchQuery.shareLink(origin: URI): URI =
    verifyPublicWebOrigin(origin).resolve("/search?" + queryString())
