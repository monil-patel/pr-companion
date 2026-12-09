using System.Collections.Concurrent;
using System.Net.Http.Headers;

namespace PrCompanion;

internal sealed class AuthorAvatars
{
    private static readonly HttpClient Client = new(new HttpClientHandler { AllowAutoRedirect = false });
    private static readonly SemaphoreSlim Limit = new(6);
    private readonly ConcurrentDictionary<string, (string? Image, DateTimeOffset Expires)> cache = new();
    private readonly HttpClient client;

    public AuthorAvatars(HttpClient? client = null) => this.client = client ?? Client;

    public async Task<List<PullRequest>> LoadAsync(List<PullRequest> prs, string token, string scope, string host, Func<PullRequest, bool>? skip = null)
    {
        foreach (var entry in cache)
            if (entry.Value.Expires <= DateTimeOffset.UtcNow) cache.TryRemove(entry.Key, out _);

        var images = await Task.WhenAll(prs.Where(p => p.Role == "reviewer" && !string.IsNullOrEmpty(p.AuthorAvatarUrl) && !(skip?.Invoke(p) ?? false))
            .GroupBy(p => p.AuthorAvatarUrl!)
            .Select(async group =>
            {
                var pr = group.First();
                var image = await GetAsync(group.Key, token, scope, pr.Provider, host, pr.Account);
                return (Url: group.Key, Image: image);
            }));
        var byUrl = images.ToDictionary(i => i.Url, i => i.Image);
        return prs.Select(pr => pr with
        {
            AuthorAvatarUrl = pr.Role == "reviewer" && !(skip?.Invoke(pr) ?? false) && pr.AuthorAvatarUrl is { } url && byUrl.TryGetValue(url, out var image) ? image : null
        }).ToList();
    }

    internal static bool IsAllowed(Uri uri, string provider, string host, string account)
    {
        if (uri.Scheme != Uri.UriSchemeHttps || !uri.IsDefaultPort || uri.UserInfo.Length > 0) return false;
        if (provider == "github")
            return uri.Host.Equals(host, StringComparison.OrdinalIgnoreCase)
                || uri.Host.Equals($"avatars.{host}", StringComparison.OrdinalIgnoreCase)
                || host.Equals("github.com", StringComparison.OrdinalIgnoreCase)
                    && uri.Host.Equals("avatars.githubusercontent.com", StringComparison.OrdinalIgnoreCase);
        if (provider != "ado") return false;
        return (uri.Host.Equals("dev.azure.com", StringComparison.OrdinalIgnoreCase)
                || uri.Host.Equals("vssps.dev.azure.com", StringComparison.OrdinalIgnoreCase))
                && uri.AbsolutePath.StartsWith($"/{Uri.EscapeDataString(account)}/", StringComparison.OrdinalIgnoreCase)
            || uri.Host.Equals($"{account}.visualstudio.com", StringComparison.OrdinalIgnoreCase)
            || uri.Host.Equals($"{account}.vssps.visualstudio.com", StringComparison.OrdinalIgnoreCase);
    }

    private async Task<string?> GetAsync(string url, string token, string scope, string provider, string host, string account)
    {
        var key = $"{scope}\n{url}";
        if (cache.TryGetValue(key, out var cached) && cached.Expires > DateTimeOffset.UtcNow) return cached.Image;
        if (!Uri.TryCreate(url, UriKind.Absolute, out var uri) || !IsAllowed(uri, provider, host, account))
        {
            AppLog.Write("avatar.url.rejected", new { provider });
            return null;
        }

        string? image = null;
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(5));
        var acquired = false;
        try
        {
            await Limit.WaitAsync(timeout.Token);
            acquired = true;
            using var request = new HttpRequestMessage(HttpMethod.Get, uri);
            request.Headers.UserAgent.ParseAdd("PrCompanion/1.0");
            request.Headers.Accept.ParseAdd("image/*");
            if (provider == "ado" || uri.Host.Equals(host, StringComparison.OrdinalIgnoreCase))
                request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
            using var response = await client.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, timeout.Token);
            response.EnsureSuccessStatusCode();
            var type = response.Content.Headers.ContentType?.MediaType;
            if (type is not ("image/png" or "image/jpeg" or "image/gif" or "image/webp"))
                throw new InvalidDataException("Unsupported avatar image type.");
            using var stream = await response.Content.ReadAsStreamAsync(timeout.Token);
            using var buffer = new MemoryStream();
            var chunk = new byte[8192];
            int count;
            while ((count = await stream.ReadAsync(chunk, timeout.Token)) > 0)
            {
                if (buffer.Length + count > 256 * 1024) throw new InvalidDataException("Avatar image exceeds the size limit.");
                buffer.Write(chunk, 0, count);
            }
            image = $"data:{type};base64,{Convert.ToBase64String(buffer.ToArray())}";
        }
        catch (Exception ex) when (ex is HttpRequestException or OperationCanceledException or IOException or InvalidDataException)
        {
            AppLog.Write("avatar.load.error", new { provider, errorType = ex.GetType().Name });
        }
        finally
        {
            if (acquired) Limit.Release();
        }
        cache[key] = (image, DateTimeOffset.UtcNow.AddMinutes(image is null ? 5 : 60));
        return image;
    }
}
