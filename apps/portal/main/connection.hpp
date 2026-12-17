#pragma once
#include <string>
#include <cstdlib>

struct Connection {
    std::string ssid, key, url, password;

    // Accept an office base URL or the complete roster endpoint.
    bool normalize() {
        if (ssid.empty() || ssid.size()>32 || key.size()>63 || (!key.empty() && key.size()<8)
            || password.size()>256 || url.size()>512) return false;
        for (auto c:password) if ((unsigned char)c<32 || c==127) return false;
        size_t start = url.rfind("https://",0)==0 ? 8 : url.rfind("http://",0)==0 ? 7 : 0;
        if (!start || url.find_first_of("?#@\\")!=std::string::npos) return false;
        for (auto c:url) if ((unsigned char)c<=32 || c==127) return false;
        auto host = url.substr(start,url.find('/',start)-start);
        auto colon = host.find(':');
        if (colon!=std::string::npos) {
            auto port = host.substr(colon+1);
            if (port.empty() || port.size()>5 || port.find_first_not_of("0123456789")!=std::string::npos
                || atoi(port.c_str())<1 || atoi(port.c_str())>65535) return false;
            host.resize(colon);
        }
        if (host.empty() || host=="localhost" || host.rfind("127.",0)==0 ||
            host.find_first_not_of("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789.-")!=std::string::npos) return false;
        while (url.back()=='/') url.pop_back();
        const std::string path = "/api/v1/portal";
        if (url.size()<path.size() || url.compare(url.size()-path.size(),path.size(),path)!=0) url+=path;
        return true;
    }
};
bool load_connection(Connection &connection);
