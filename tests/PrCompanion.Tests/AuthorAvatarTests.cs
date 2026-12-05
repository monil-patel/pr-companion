using System.Net;
using System.Net.Http.Headers;
using Xunit;

namespace PrCompanion.Tests;

public sealed class AuthorAvatarTests
{
    [Theory]
    [InlineData("https://avatars.githubusercontent.com/u/42", "github", "github.com", "alex", true)]
    [InlineData("https://github.example.com/avatar/42", "github", "github.example.com", "alex", true)]
    [InlineData("https://avatars.team.ghe.com/u/42", "github", "team.ghe.com", "alex", true)]
    [InlineData("https://dev.azure.com/contoso/_apis/GraphProfile/MemberAvatars/42", "ado", "dev.azure.com", "contoso", true)]
    [InlineData("https://vssps.dev.azure.com/contoso/_apis/GraphProfile/MemberAvatars/42", "ado", "dev.azure.com", "contoso", true)]
    [InlineData("https://contoso.visualstudio.com/_apis/GraphProfile/MemberAvatars/42", "ado", "dev.azure.com", "contoso", true)]
    [InlineData("https://contoso.vssps.visualstudio.com/_apis/GraphProfile/MemberAvatars/42", "ado", "dev.azure.com", "contoso", true)]
    [InlineData("http://github.com/avatar/42", "github", "github.com", "alex", false)]
    [InlineData("https://github.com:444/avatar/42", "github", "github.com", "alex", false)]
    [InlineData("https://user@github.com/avatar/42", "github", "github.com", "alex", false)]
    [InlineData("https://github.com.evil.example/avatar/42", "github", "github.com", "alex", false)]
    [InlineData("https://avatars.githubusercontent.com/u/42", "github", "github.example.com", "alex", false)]
    [InlineData("https://dev.azure.com/other/_apis/avatar/42", "ado", "dev.azure.com", "contoso", false)]
    [InlineData("https://other.visualstudio.com/_apis/avatar/42", "ado", "dev.azure.com", "contoso", false)]
    [InlineData("https://evil.example/avatar/42", "ado", "dev.azure.com", "contoso", false)]
    public void AllowsOnlyHttpsAvatarsFromTheAccountService(string url, string provider, string host, string account, bool allowed)
    {
        Assert.Equal(allowed, AuthorAvatars.IsAllowed(new Uri(url), provider, host, account));
    }

    [Theory]
    [InlineData("github", "github.com", "alex", "https://avatars.githubusercontent.com/u/42", false)]
    [InlineData("github", "github.example.com", "alex", "https://github.example.com/avatar/42", true)]
    [InlineData("ado", "dev.azure.com", "contoso", "https://dev.azure.com/contoso/_apis/avatar/42", true)]
    public async Task DownloadsOncePerAccountAndKeepsCredentialsOutOfImageData(
        string provider, string host, string account, string url, bool authenticated)
    {
        var calls = 0;
        using var client = new HttpClient(new ImageHandler(request =>
        {
            calls++;
            Assert.Equal(authenticated ? "Bearer test-token" : null, request.Headers.Authorization?.ToString());
            return ImageResponse([1, 2, 3]);
        }));
        var avatars = new AuthorAvatars(client);
        var pr = MakePr(provider, account, url);
        var result = await avatars.LoadAsync([pr, pr with { Number = 43 }], "test-token", "account-one", host);
        Assert.All(result, item => Assert.Equal("data:image/png;base64,AQID", item.AuthorAvatarUrl));
        Assert.Equal(1, calls);
        await avatars.LoadAsync([pr], "test-token", "account-one", host);
        Assert.Equal(1, calls);
        await avatars.LoadAsync([pr], "test-token", "account-two", host);
        Assert.Equal(2, calls);
    }

    [Theory]
    [InlineData("unsupported")]
    [InlineData("oversized")]
    [InlineData("unauthorized")]
    [InlineData("redirect")]
    public async Task FailedAvatarsUseFallbackWithoutFailingPullRequests(string failure)
    {
        var calls = 0;
        using var client = new HttpClient(new ImageHandler(_ =>
        {
            calls++;
            return failure switch
            {
                "unsupported" => ImageResponse([1], "image/svg+xml"),
                "oversized" => ImageResponse(new byte[256 * 1024 + 1]),
                "redirect" => new HttpResponseMessage(HttpStatusCode.Redirect),
                _ => new HttpResponseMessage(HttpStatusCode.Unauthorized)
            };
        }));
        var avatars = new AuthorAvatars(client);
        var pr = MakePr("github", "alex", "https://avatars.githubusercontent.com/u/42");
        var result = await avatars.LoadAsync([pr], "test-token", "account", "github.com");
        Assert.Null(Assert.Single(result).AuthorAvatarUrl);
        await avatars.LoadAsync([pr], "test-token", "account", "github.com");
        Assert.Equal(1, calls);
    }

    [Fact]
    public async Task DoesNotFetchUntrustedUrlsOrAvatarsForAuthoredRows()
    {
        using var client = new HttpClient(new ImageHandler(_ => throw new InvalidOperationException("Unexpected avatar request.")));
        var avatars = new AuthorAvatars(client);
        var pr = MakePr("github", "alex", "https://evil.example/avatar");
        var result = await avatars.LoadAsync(
            [pr, pr with { Role = "author", AuthorAvatarUrl = "https://avatars.githubusercontent.com/u/42" }],
            "test-token", "account", "github.com");
        Assert.All(result, item => Assert.Null(item.AuthorAvatarUrl));
    }

    private static PullRequest MakePr(string provider, string account, string url) =>
        new(provider, account, "key", "https://github.com/acme/app/pull/42", "https://github.com/acme/app", null,
            "acme", "app", 42, "reviewer", "Alex", "Title", "feature", "main", DateTimeOffset.UtcNow, "Updated",
            "pending", false, false, false, 0, new Checks("unknown", 0, 0, 0, []), [], AuthorAvatarUrl: url);

    private static HttpResponseMessage ImageResponse(byte[] bytes, string type = "image/png")
    {
        var response = new HttpResponseMessage(HttpStatusCode.OK) { Content = new ByteArrayContent(bytes) };
        response.Content.Headers.ContentType = new MediaTypeHeaderValue(type);
        return response;
    }

    private sealed class ImageHandler(Func<HttpRequestMessage, HttpResponseMessage> respond) : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken) =>
            Task.FromResult(respond(request));
    }
}
