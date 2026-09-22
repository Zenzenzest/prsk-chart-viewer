// Portable subset of MMW's IO string helpers (MIT). The original IO.cpp pulls
// in Windows/zlib for file + compression support, which the web build doesn't
// need; only these string utilities are required by the SUS parser.
#include "IO.h"
#include <algorithm>
#include <cctype>

namespace IO
{
	bool startsWith(const std::string_view& line, const std::string_view& key)
	{
		if (line.length() < key.length())
			return false;

		return std::equal(key.begin(), key.end(), line.begin());
	}

	bool endsWith(const std::string_view& line, const std::string_view& key)
	{
		if (line.length() < key.length())
			return false;

		return std::equal(key.rbegin(), key.rend(), line.rbegin());
	}

	bool isDigit(const std::string_view& str)
	{
		if (str.empty())
			return false;

		return std::all_of(str.begin() + (str.at(0) == '-' ? 1 : 0), str.end(),
			[](unsigned char c) { return std::isdigit(c) != 0; });
	}

	std::string trim(const std::string& line)
	{
		if (line.empty())
			return line;

		size_t start = line.find_first_not_of(" ");
		if (start == std::string::npos)
			return "";
		size_t end = line.find_last_not_of(" ");

		return line.substr(start, end - start + 1);
	}

	std::vector<std::string> split(const std::string& line, const std::string& delim)
	{
		std::vector<std::string> values;
		size_t start = 0;
		size_t end = line.length() - 1;

		while (start < line.length() && end != std::string::npos)
		{
			end = line.find_first_of(delim, start);
			values.push_back(line.substr(start, end - start));

			start = end + 1;
		}

		return values;
	}
}
