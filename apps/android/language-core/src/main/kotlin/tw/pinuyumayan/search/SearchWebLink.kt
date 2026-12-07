package tw.pinuyumayan.search

import java.net.URI

internal fun verifyPublicWebOrigin(origin: URI): URI {
    require(origin.scheme == "https" && origin.host == "beta.pinuyumayan.tw")
    require(origin.port == -1 || origin.port == 443)
    require(origin.rawUserInfo == null && origin.rawQuery == null && origin.rawFragment == null)
    require(origin.rawPath == "" || origin.rawPath == "/")
    return origin
}

internal fun SearchQuery.shareLink(origin: URI): URI =
    verifyPublicWebOrigin(origin).resolve("/search?" + queryString())
