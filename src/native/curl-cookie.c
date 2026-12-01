/*
 * libcurl hook for libgourou's acsmdownloader.
 *
 * acsmdownloader downloads Google book bytes with libcurl but never loads
 * Google cookies, so Google returns HTTP 429. This hook sets CURLOPT_COOKIEFILE
 * from ADEPT_COOKIE_FILE before every curl_easy_perform().
 *
 * Cookies are loaded from a Netscape cookie file scoped to .google.com, so
 * they are not sent to Adobe endpoints.
 */

#define _GNU_SOURCE
#include <curl/curl.h>
#include <dlfcn.h>
#include <stdlib.h>

typedef CURLcode (*curl_easy_perform_fn)(CURL *);
typedef CURLcode (*curl_easy_setopt_fn)(CURL *, CURLoption, ...);

CURLcode curl_easy_perform(CURL *handle)
{
    static curl_easy_perform_fn real_perform;
    static curl_easy_setopt_fn real_setopt;

    if (!real_perform)
        real_perform = (curl_easy_perform_fn)dlsym(RTLD_NEXT, "curl_easy_perform");
    if (!real_setopt)
        real_setopt = (curl_easy_setopt_fn)dlsym(RTLD_NEXT, "curl_easy_setopt");

    const char *cookieFile = getenv("ADEPT_COOKIE_FILE");
    if (cookieFile && cookieFile[0])
        real_setopt(handle, CURLOPT_COOKIEFILE, cookieFile);

    return real_perform(handle);
}
